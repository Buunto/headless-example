# Buunto headless example

A minimal headless Shopify storefront, in plain JavaScript, that sells one product with a [Buunto](https://buunto.com) delivery or pickup date. One HTML page and two JavaScript modules: no framework, no build step, no dependencies.

It shows the whole contract between a custom storefront and Buunto:

1. **Availability**: Buunto's Headless API gives the methods, dates and time slots the product can use.
2. **Picker**: plain `<select>`s for the method, location, date and time slot.
3. **Cart**: a Storefront API cart (`cartCreate`) holding the customer's choice in one attribute, `__buunto_selection`.
4. **Checkout**: the cart's `checkoutUrl`. Buunto's checkout validation and delivery option sync take it from there.

## Run it

1. In the Shopify admin: **Settings → Apps and sales channels → Headless**, create a storefront and copy its **public access token**. Public tokens are made for the browser.
2. In Buunto, set **Widget placement** > **Where should the widget be displayed?** to **On the cart page** (**On the cart page and drawer** on some stores; see [What goes on the cart](#what-goes-on-the-cart)).
3. Fill in `config.js`: the shop domain, the token, the product handle, the store's time zone, and the locations each method offers in Buunto.
4. Serve the folder from any static host. ES modules don't load from `file://`, so locally:

   ```bash
   python3 -m http.server 8080
   ```

   and open <http://localhost:8080>. You can also override the config from the URL: `?token=...&product=...&shop=...&api=...`.

## The contract

### Buunto Headless API

Base URL `https://datepicker.buunto.com`. No key, any origin, 500 requests per 5 minutes per IP. Errors come back as `{ "reason": "..." }` with a 4xx status.

| Endpoint                           | Returns                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/available_dates`      | `{ METHOD: [{ date, formatted, soldOut, remaining? }] }`. The keys are the methods the product can use.                        |
| `GET /api/v1/available_time_slots` | `[{ from, to, formatted, disabled, soldOut, remaining? }]` for one `date` and `method`. Empty when the date has no time slots. |
| `GET /api/v1/cut_off_times`        | `{ METHOD: { firstAvailableDate, cutOffTime } }`                                                                               |

Every call takes:

- `shop`: the store's `myshopify.com` domain.
- `productVariantIds`: numeric variant IDs, comma-separated. Buunto looks up the products' tags and collections itself, so the merchant's product-specific settings apply without you sending them.
- `locationId`: the Shopify location's numeric ID, when the method has locations to choose from. Dates and limits can differ by location.

`available_dates` also takes `withTimeSlots=true`, but it fails when there are more than 50 dates, so this example asks for time slots once a date is picked.

### What goes on the cart

One cart attribute, `__buunto_selection`. It's all Buunto needs: checkout validation and delivery option sync read it at checkout, and once the order is placed Buunto reads it to tag the order, count it towards order limits and add it to Google Calendar.

| Field         | Value                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------ |
| `METHOD`      | A key of `available_dates`, e.g. `STORE_PICKUP`                                            |
| `DATE`        | The date's `date`, `YYYY-MM-DD`                                                            |
| `TIME_SLOT`   | `from - to` from the time slot's `from` and `to`, in 24-hour time, not its `formatted` one |
| `LOCATION_ID` | The Shopify location's numeric ID                                                          |

Joined with `|`, empty fields left empty: `LOCAL_DELIVERY|2026-12-01|10:00 - 11:00|` or `STORE_PICKUP|2026-12-01||12345678901`. The full format is in [Buunto's Headless API docs](https://www.buunto.com/docs/developers/headless-api#the-__buunto_selection-attribute).

The example saves it on the cart: one date for the whole order. Buunto reads it there when the store's date picker is set to show **On the cart page** (**Widget placement** > **Where should the widget be displayed?**). It's the simplest setup and fits most stores. If each product needs its own date, set it to **On the product page** instead and save the attribute on each cart line. Checkout validation and the placed order fall back to the other place, but delivery option sync doesn't: a selection in the wrong place passes checkout without getting the matching rate.

Buunto's own widget also writes readable attributes, such as `Delivery Date: 1 December 2026`, so staff and customers can read the choice on the order. You don't need them. If you add them, use the `formatted` values and keep them in line with `__buunto_selection`: when the two disagree, Buunto may keep the readable one.

### Checkout

Open the cart's `checkoutUrl`. With **Checkout validation** on, checkout refuses a missing or unavailable selection. With **Delivery option sync** on, it offers the shipping rate that matches the method, date and location.

## Porting it

To Next.js, Hydrogen, vercel/shop or anything else, keep:

- the three Headless API calls and their parameters (`availabilityParams()`, `refreshAvailability()`, `refreshTimeSlots()`);
- `toAttributes()`: the `__buunto_selection` format above;
- writing it on the cart in `cartCreate` (`cartAttributesUpdate` on an existing cart), with the store's date picker set to show on the cart page;
- the checks before checkout: a date, a location when the method has some, a time slot when the date has some.

Only there for the demo:

- the DOM code, the method names and the URL overrides in `config.js`;
- a cart with a single product. With several products, ask for availability with all their variant IDs. Mixed carts aren't covered here yet.

Prompt for an AI agent porting it: _"Port this Buunto headless example to <framework>. Keep the Buunto API calls, the `__buunto_selection` format in `toAttributes()`, and writing it on the cart. Replace the DOM code with components. Keep config values in environment variables."_

## Licence

MIT
