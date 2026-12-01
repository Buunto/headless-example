// Everything specific to one store. In a real storefront this comes from environment variables or your CMS.
export const config = {
	// The store's myshopify.com domain. Buunto's Headless API takes it as the `shop` parameter.
	shop: "your-store.myshopify.com",

	// A Storefront API *public* access token (Shopify admin > Settings > Apps and sales channels > Headless).
	// Public tokens are made to be shipped to the browser.
	storefrontToken: "",
	storefrontApiVersion: "2026-10",

	// Buunto's Headless API. No key, any origin. Rate limit: 500 requests per 5 minutes per IP.
	buuntoApi: "https://datepicker.buunto.com",

	// The store's time zone (Shopify admin > Settings > General). Buunto's cut-off times are in it, without an offset.
	storeTimeZone: "Europe/London",

	// The one product this demo sells
	productHandle: "",

	// Which Shopify locations the customer picks from, per method, as set up in Buunto
	// (Delivery methods > the method > Locations). The Headless API doesn't list them, so they're copied here.
	// A location's ID is the number at the end of its URL in the Shopify admin (Settings > Locations > the location).
	// Leave a method out when it has no locations to choose from.
	locationsByMethod: {
		// STORE_PICKUP: [
		// 	{ id: 12345678901, name: "High Street shop" },
		// 	{ id: 23456789012, name: "Warehouse" }
		// ]
	},

	// What the picker calls each method. Only shown to the customer: Buunto reads the method key, not these names.
	methodNames: {
		LOCAL_DELIVERY: "Local delivery",
		STORE_PICKUP: "Store pickup",
		SHIPPING: "Shipping"
	}
}

// Demo only: override the config from the page's URL, e.g. ?api=http://localhost:3000&token=...&product=croissant
const params = new URLSearchParams(window.location.search)
if (params.get("api")) config.buuntoApi = params.get("api")
if (params.get("token")) config.storefrontToken = params.get("token")
if (params.get("product")) config.productHandle = params.get("product")
if (params.get("shop")) config.shop = params.get("shop")
