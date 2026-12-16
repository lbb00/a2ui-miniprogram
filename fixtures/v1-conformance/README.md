# Upstream A2UI v1.0 Conformance Fixtures

Synced from `a2ui-project/a2ui` (`main` branch) for non-destructive conformance verification against `A2UIEngine` and `data-model.js`.

## Structure

- `examples/`: All 43 `catalogs/basic/v1/examples/*.json` files (using `"version": "1.0"`, `@checks`, `scaffold-*`, etc.).
- `spec-cases/`: Upstream `specification/v1_0/test/cases/` JSON test cases (`text_variants.json`, `function_catalog_validation.json`, `dynamic_value_validation.json`).
- `catalogs/`: Test catalog definitions from `conformance/test_data/catalogs/` (`simplified_catalog_v1_0.json`, `custom_catalog_v1_0.json`, `list_item_action_catalog_v09.json`).
- `vectors/`: Extracted JSON conformance vectors from `conformance/core/` (`expressions.yaml`, `functions.yaml`, `add_catalog.yaml`, `node_resolution.yaml`, `validation_result.yaml`).
