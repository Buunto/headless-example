// A minimal headless storefront that sells one product with a Buunto delivery or pickup date.
//
// 1. Availability: Buunto's Headless API gives the methods, dates and time slots for the product.
// 2. Picker: plain form controls.
// 3. Cart: a Storefront API cart, with the customer's choice in the __buunto_selection attribute.
// 4. Checkout: Shopify's checkout, where Buunto's checkout validation and delivery option sync read that choice.
//
// The DOM code is only there for the demo. The parts to keep when porting are marked "Buunto:".

import { config } from "./config.js"

const $ = (id) => document.getElementById(id)

const state = {
	product: undefined,
	variant: undefined,
	// Buunto: { LOCAL_DELIVERY: [...dates], STORE_PICKUP: [...] }, one key per method the product can use
	datesByMethod: {},
	cutOffByMethod: {},
	// The cut-off that has already passed and been refreshed, so it's only refreshed once
	expiredCutOff: undefined,
	method: undefined,
	locationId: undefined,
	date: undefined,
	timeSlots: [],
	timeSlot: undefined
}

// Each refresh gets a number, so a slow response can't overwrite a newer one
let availabilityRequest = 0
let timeSlotsRequest = 0

// ---------------------------------------------------------------------------------------------------------------------
// Shopify Storefront API
// ---------------------------------------------------------------------------------------------------------------------

async function storefront(query, variables = {}) {
	const response = await fetch(`https://${config.shop}/api/${config.storefrontApiVersion}/graphql.json`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"X-Shopify-Storefront-Access-Token": config.storefrontToken
		},
		body: JSON.stringify({ query, variables })
	})
	const body = await response.json()
	if (!response.ok || body.errors) {
		throw new Error(`Storefront API: ${JSON.stringify(body.errors ?? body)}`)
	}
	return body.data
}

async function loadProduct(handle) {
	const data = await storefront(
		`query Product($handle: String!) {
			product(handle: $handle) {
				title
				featuredImage { url altText }
				variants(first: 50) {
					nodes { id title availableForSale price { amount currencyCode } }
				}
			}
		}`,
		{ handle }
	)
	if (!data.product) throw new Error(`No product with the handle "${handle}"`)
	return data.product
}

// Buunto: write the selection on the cart, one date for the whole order. Buunto reads it there when the store's date
// picker is set to show on the cart page (Buunto > Widget placement), so set it to that.
async function createCart(variantId, quantity, attributes) {
	const data = await storefront(
		`mutation CartCreate($input: CartInput!) {
			cartCreate(input: $input) {
				cart { id checkoutUrl }
				userErrors { field message }
				warnings { code message }
			}
		}`,
		{
			input: {
				lines: [{ merchandiseId: variantId, quantity }],
				attributes
			}
		}
	)
	const { cart, userErrors, warnings } = data.cartCreate
	if (warnings?.length) console.warn("cartCreate warnings", warnings)
	if (userErrors.length) throw new Error(userErrors.map((error) => error.message).join("\n"))
	return cart
}

// ---------------------------------------------------------------------------------------------------------------------
// Buunto Headless API
// ---------------------------------------------------------------------------------------------------------------------

async function buunto(path, params) {
	const url = new URL(path, config.buuntoApi)
	for (const [key, value] of Object.entries(params)) {
		if (value != null && value !== "") url.searchParams.set(key, value)
	}
	const response = await fetch(url)
	const body = await response.json().catch(() => undefined)
	if (!response.ok) {
		// Buunto's errors are { reason: "..." }
		throw new Error(`Buunto: ${body?.reason ?? response.statusText}`)
	}
	return body
}

// Buunto: the parameters every availability call takes.
// - shop: the myshopify.com domain.
// - productVariantIds: the numeric variant IDs. Buunto looks up the product's tags and collections itself, so
//   custom settings for the product apply without sending them.
// - locationId: the Shopify location's numeric ID, when the method has locations to choose from.
function availabilityParams() {
	return {
		shop: config.shop,
		productVariantIds: numericId(state.variant.id),
		locationId: state.locationId
	}
}

// Buunto: GET /api/v1/available_dates returns { METHOD: [{ date, formatted, soldOut, remaining? }] }. Its keys are
// the methods the product can use. Time slots come from available_time_slots once a date is picked: asking for them
// here (withTimeSlots=true) fails when there are more than 50 dates.
async function refreshAvailability() {
	const request = ++availabilityRequest
	setError("")
	const [datesByMethod, cutOffByMethod] = await Promise.all([
		buunto("/api/v1/available_dates", availabilityParams()),
		// Buunto: { METHOD: { firstAvailableDate, cutOffTime } }, for "order by ... to get it on ..." messages
		buunto("/api/v1/cut_off_times", availabilityParams())
	])
	if (request !== availabilityRequest) return
	state.datesByMethod = datesByMethod
	state.cutOffByMethod = cutOffByMethod

	const methods = Object.keys(datesByMethod)
	if (!methods.includes(state.method)) state.method = methods[0]
	renderMethods(methods)
	renderLocations()
	renderDates()
}

// Buunto: GET /api/v1/available_time_slots returns [{ from, to, formatted, disabled, soldOut, remaining? }] for one
// date and method. An empty list means the date has no time slots.
async function refreshTimeSlots() {
	const request = ++timeSlotsRequest
	state.timeSlots = []
	state.timeSlot = undefined
	renderTimeSlots()
	if (!state.date) return
	const timeSlots = await buunto("/api/v1/available_time_slots", {
		...availabilityParams(),
		method: state.method,
		date: state.date.date
	})
	if (request !== timeSlotsRequest) return
	state.timeSlots = timeSlots
	renderTimeSlots()
}

// ---------------------------------------------------------------------------------------------------------------------
// The selection Buunto reads
// ---------------------------------------------------------------------------------------------------------------------

// Buunto: the one attribute Buunto needs, __buunto_selection: METHOD|DATE|TIME_SLOT|LOCATION_ID.
// - METHOD: a key of available_dates, e.g. STORE_PICKUP.
// - DATE: the date's `date`, YYYY-MM-DD.
// - TIME_SLOT: "from - to" built from the time slot's `from` and `to`, in 24-hour time, e.g. "10:00 - 11:00". Not
//   its `formatted` value.
// - LOCATION_ID: the Shopify location's numeric ID.
// Empty fields stay empty: "STORE_PICKUP|2026-12-01||12345678901".
//
// Checkout validation and delivery option sync read it at checkout. Once the order is placed, Buunto reads it to tag
// the order, count it towards order limits and add it to Google Calendar.
function toAttributes() {
	const { method, date, timeSlot, locationId } = state
	const timeSlotValue = timeSlot ? `${timeSlot.from} - ${timeSlot.to}` : ""
	return [{ key: "__buunto_selection", value: `${method}|${date.date}|${timeSlotValue}|${locationId ?? ""}` }]
}

async function checkout(event) {
	event.preventDefault()
	setError("")
	$("submit").disabled = true
	try {
		const quantity = Math.max(1, parseInt($("quantity").value, 10) || 1)
		const cart = await createCart(state.variant.id, quantity, toAttributes())
		// Buunto: nothing else to do. Checkout validation blocks a missing or unavailable selection, and delivery option
		// sync offers the shipping rate that matches it.
		window.location.href = cart.checkoutUrl
	} catch (error) {
		setError(error.message)
		renderSubmit()
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// Rendering (demo only)
// ---------------------------------------------------------------------------------------------------------------------

function renderProduct() {
	const { product } = state
	$("product-title").textContent = product.title
	if (product.featuredImage) {
		$("product-image").src = product.featuredImage.url
		$("product-image").alt = product.featuredImage.altText ?? ""
		$("product-image").hidden = false
	}
	const variants = product.variants.nodes
	setOptions(
		$("variant"),
		variants.map((variant) => ({ value: variant.id, label: variant.title, disabled: !variant.availableForSale })),
		state.variant.id
	)
	$("variant-field").hidden = variants.length < 2
	renderPrice()
}

function renderPrice() {
	const { amount, currencyCode } = state.variant.price
	$("product-price").textContent = new Intl.NumberFormat(undefined, {
		style: "currency",
		currency: currencyCode
	}).format(Number(amount))
}

function renderMethods(methods) {
	setOptions(
		$("method"),
		methods.map((method) => ({ value: method, label: config.methodNames[method] ?? method })),
		state.method
	)
	// Only one method: nothing to choose
	$("method-field").hidden = methods.length < 2
}

function methodLocations() {
	return config.locationsByMethod[state.method] ?? []
}

function renderLocations() {
	const locations = methodLocations()
	if (!locations.some((location) => location.id === state.locationId)) state.locationId = undefined
	setOptions(
		$("location"),
		[
			{ value: "", label: "Choose a location" },
			...locations.map((location) => ({ value: String(location.id), label: location.name }))
		],
		state.locationId ? String(state.locationId) : ""
	)
	$("location-field").hidden = locations.length === 0
}

function renderDates() {
	const needsLocation = methodLocations().length > 0 && !state.locationId
	const dates = state.datesByMethod[state.method] ?? []
	state.date = dates.find((date) => date.date === state.date?.date && !date.soldOut)
	setOptions(
		$("date"),
		[
			{ value: "", label: dates.length ? "Choose a date" : "No dates available" },
			...dates.map((date) => ({
				value: date.date,
				label: date.soldOut ? `${date.formatted} (sold out)` : date.formatted,
				disabled: date.soldOut
			}))
		],
		state.date?.date ?? ""
	)
	$("date-field").hidden = needsLocation

	renderCountdown()
	refreshTimeSlots().catch((error) => setError(error.message))
}

// "Order within 2 h 05 min to get it on November 25, 2026". Checked every second, so it changes on the minute.
function renderCountdown() {
	const cutOff = state.cutOffByMethod[state.method]
	if (!cutOff) {
		$("cut-off").textContent = ""
		return
	}
	const remaining = storeTimeToDate(cutOff.cutOffTime, config.storeTimeZone) - Date.now()
	if (remaining <= 0) {
		$("cut-off").textContent = ""
		// The first date has just closed: ask again, once per cut-off, for the dates and the next cut-off
		if (state.expiredCutOff !== cutOff.cutOffTime) {
			state.expiredCutOff = cutOff.cutOffTime
			run(refreshAvailability())
		}
		return
	}
	const firstDate = state.datesByMethod[state.method]?.find((date) => date.date === cutOff.firstAvailableDate)
	$("cut-off").textContent =
		`Order within ${formatDuration(remaining)} to get it on ${firstDate?.formatted ?? cutOff.firstAvailableDate}.`
}

// Buunto: cutOffTime is "YYYY-MM-DD HH:mm:ss" in the store's time zone, without an offset. new Date() would read it in
// the customer's time zone, so turn it into an instant with the store's time zone.
function storeTimeToDate(storeTime, timeZone) {
	const [y, mo, d, h, mi, s] = storeTime.split(/[- :]/).map(Number)
	const asUtc = Date.UTC(y, mo - 1, d, h, mi, s || 0)
	// Twice, so a cut-off right after a daylight saving change gets the offset in force at that time
	let instant = asUtc - timeZoneOffset(new Date(asUtc), timeZone)
	instant = asUtc - timeZoneOffset(new Date(instant), timeZone)
	return new Date(instant)
}

// How far ahead of UTC the time zone is at that instant, in milliseconds
function timeZoneOffset(date, timeZone) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric"
	}).formatToParts(date)
	const value = (type) => Number(parts.find((part) => part.type === type).value)
	const wallTime = Date.UTC(
		value("year"),
		value("month") - 1,
		value("day"),
		value("hour"),
		value("minute"),
		value("second")
	)
	return wallTime - (date.getTime() - date.getMilliseconds())
}

// Hours and minutes, rounded up so it never says "0 min" before the cut-off
function formatDuration(ms) {
	const totalMinutes = Math.ceil(ms / 60000)
	const hours = Math.floor(totalMinutes / 60)
	const minutes = totalMinutes % 60
	return hours > 0 ? `${hours} h ${String(minutes).padStart(2, "0")} min` : `${minutes} min`
}

setInterval(renderCountdown, 1000)

function renderTimeSlots() {
	const { timeSlots } = state
	setOptions(
		$("time-slot"),
		[
			{ value: "", label: "Choose a time" },
			...timeSlots.map((timeSlot) => ({
				value: `${timeSlot.from}-${timeSlot.to}`,
				label: timeSlot.soldOut ? `${timeSlot.formatted} (sold out)` : timeSlot.formatted,
				disabled: timeSlot.disabled || timeSlot.soldOut
			}))
		],
		state.timeSlot ? `${state.timeSlot.from}-${state.timeSlot.to}` : ""
	)
	$("time-slot-field").hidden = timeSlots.length === 0
	renderSubmit()
}

function renderSubmit() {
	const needsLocation = methodLocations().length > 0 && !state.locationId
	const needsTimeSlot = state.timeSlots.length > 0 && !state.timeSlot
	$("submit").disabled = !state.date || needsLocation || needsTimeSlot
}

function setOptions(select, options, selectedValue) {
	select.replaceChildren(
		...options.map(({ value, label, disabled }) => {
			const option = new Option(label, value, false, value === selectedValue)
			option.disabled = !!disabled
			return option
		})
	)
}

function setError(message) {
	$("error").textContent = message
}

function numericId(gid) {
	return gid.split("/").pop()
}

// ---------------------------------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------------------------------

function run(promise) {
	promise.catch((error) => setError(error.message))
}

$("variant").addEventListener("change", (event) => {
	state.variant = state.product.variants.nodes.find((variant) => variant.id === event.target.value)
	renderPrice()
	run(refreshAvailability())
})

$("method").addEventListener("change", (event) => {
	state.method = event.target.value
	state.locationId = undefined
	run(refreshAvailability())
})

$("location").addEventListener("change", (event) => {
	state.locationId = event.target.value ? Number(event.target.value) : undefined
	// Dates and limits can differ by location
	run(refreshAvailability())
})

$("date").addEventListener("change", (event) => {
	state.date = state.datesByMethod[state.method]?.find((date) => date.date === event.target.value)
	run(refreshTimeSlots())
})

$("time-slot").addEventListener("change", (event) => {
	state.timeSlot = state.timeSlots.find((timeSlot) => `${timeSlot.from}-${timeSlot.to}` === event.target.value)
	renderSubmit()
})

$("form").addEventListener("submit", checkout)

async function init() {
	const missing = [
		config.shop === "your-store.myshopify.com" && "shop",
		!config.storefrontToken && "storefrontToken",
		!config.productHandle && "productHandle"
	].filter(Boolean)
	if (missing.length) {
		throw new Error(`Fill in ${missing.join(", ")} in config.js (see the README).`)
	}
	const product = await loadProduct(config.productHandle)
	state.product = product
	state.variant = product.variants.nodes.find((variant) => variant.availableForSale) ?? product.variants.nodes[0]
	renderProduct()
	await refreshAvailability()
}

run(init())
