# Listing adapters

The example registry uses synthetic data. To try a parser, replace the adapter and params in the demo source with this offline example. Keep its source key and facility mapping.

```yaml
adapter: source_g
params:
  facility_key: demo-depot
  documents:
    html: "<main>Room 4 m². Price 650</main>"
  listings:
    - external_id: demo-room
      name: Demo room
      size_m2: 4
      price_regex: 'Price (\d+)'
```

This produces a listed room at NOK 650 with unknown availability. The source aliases, sample selectors and field names are illustrative. Adapt them to the format you have permission to process.

| Adapter | Inputs under `params.documents` |
| --- | --- |
| `source_a` | `settings.sites` with unit types and availability. Optional `campaign`, `upcoming` and `reservations`. Use `params.site_facilities` to map site IDs or codes to facility keys. |
| `source_b` | `html` with price cells and status images or text. Optional `sitemap` XML. Set `params.expected_rows` for row-based matching. |
| `source_c` | `facilities` area tree and `units` indexed by facility ID and group. Each facility ID becomes its facility key. |
| `source_d` | `products` and `availability.storefront` indexed by product ID. Additional windows, `details` and `shop_html` are optional. |
| `source_e` | `html` with room cards or `rest` as JSON text containing rendered HTML. |
| `source_f` | `html` with one facility's listing cards, dimensions, prices and reservation dates. |
| `source_g` | `html` or a `pages` mapping of labels to HTML. Configure `params.listings` with patterns as shown above. |
| `source_h` | `html` containing a size selector. Optional `schema`, `containers` HTML and `metadata`. |

For `source_b`, `source_e`, `source_g` and `source_h`, you can replace the main HTML input with an explicit `params.url` for an authorized public HTTPS page. These adapters use the shared HTTP client for a GET. The remaining parsers operate on supplied documents only. Keep private configuration and captured inputs outside version control.

Run `python -m pytest tests/adapters` from the backend directory after installing the test dependencies. [Synthetic examples](tests/adapters/test_public_parsers.py) cover each format.
