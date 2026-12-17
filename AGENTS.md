# Repository Guidelines

## Project Structure

- `scripts/inspect_data.py` profiles local CSVs. `scripts/preprocess.py` joins inventory and sales by store and product and writes `data/processed/inventory_processed.csv`. Synchronize Google Sheets separately.
- `workflows/inventory_automation.json` contains the n8n nodes, JavaScript, Gemini prompt, HTML template and Slack blocks. Edit the Build HTML Report node for PDF layout changes.
- `compose.yaml` defines n8n and Gotenberg. `docs/index.html` is a synthetic example.

## Workflow Versioning and Synchronization

Maintain only `workflows/inventory_automation.json` in Git. Never create v3, v4 or other version-suffixed workflow files. Use Git commits and tags for history.

1. Export local n8n edits into ignored `workflows/local/`. Keep backups in ignored `workflows/backups/`.
2. Compare the export locally with the canonical file. Transfer intended functional changes only. Preserve the four configuration placeholders documented in README, empty pinData and inactive state.
3. Never commit secrets, credential references, internal resource IDs, cached URLs, instance metadata, webhook IDs or real business data. Review the diff and run tests before committing.
4. To sync back, import the canonical file into a separate inactive workflow, reconnect local resources per README and validate with synthetic data and external integrations disconnected before deployment.

## Development and Testing

Use a Python virtual environment with pandas and NumPy. Run `python scripts/preprocess.py` only after checking the reference date. It overwrites the processed CSV. Run `docker compose up -d` for local services.

Run `python3 -m json.tool workflows/inventory_automation.json > /dev/null` and `node --test tests/report.test.js` from the root. Keep tests in `tests/*.test.js`. Verify inventory boundaries, AI fallback, escaping, tables and Slack messages. Review changes to fixed synthetic expectations in `tests/fixtures/report.json` independently.

## Style and Reviews

Use four spaces and snake_case in Python. Use two spaces, camelCase locals and semicolons in JavaScript. Preserve snake_case payload keys and uppercase risk labels. Use imperative commit subjects. Describe business impact and validation in pull requests. Include redacted examples for visual changes.
