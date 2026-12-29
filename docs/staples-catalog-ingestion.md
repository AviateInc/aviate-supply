# Staples catalog ingestion

The Staples exhibit importer validates the dated worksheet and stages its rows in the local commerce PostgreSQL database. The selected worksheet supplies the effective date. The workbook preamble provides source context, including the confidentiality marking and CONUS scope. The importer processes product rows after the headers.

## Preview and stage a workbook

From the repository root, preview the workbook without a database connection.

```powershell
npm run staples:catalog -- "<path-to-exhibit.xlsx>"
```

To write the private staging records, point `DATABASE_URL` at the intended commerce database, supply its credentials through the existing database environment, and apply migrations before staging.

```powershell
npm run db:migrate
npm run staples:catalog -- "<path-to-exhibit.xlsx>" --stage
```

The command prints counts and the batch ID. It keeps supplier price and cost values out of console output. Each successful batch records its file hash, worksheet, effective date, and source row numbers. Staging commits all rows together. Repeating a workbook with the same file hash returns the existing batch.

## Reconcile the staged data

`staples_catalog_private.import_batches` holds import provenance and aggregate counts. `staples_catalog_private.exhibit_rows` holds supplier identifiers, unit and pack data, classifications, action flags and source metadata. Supplier prices and costs retain their source precision in dedicated numeric fields. The storefront reads the existing catalog tables.

- Review rows flagged `duplicate_sku` before matching them to product records. Keep their individual units and source row numbers during review.
- Review the supplier action markers independently. A deletion is staged as a supplier instruction for a later catalog reconciliation. Unavailable-price rows and zero amounts need review before pricing.
- Confirm rights, contract scope, approved selling prices, availability, image rights and the effective date before enabling catalog publication. Source material flags and country-of-origin entries are supplied metadata for review.

The January 29, 2027 exhibit was staged locally with 25,045 rows across 25,031 distinct SKUs. Fourteen SKUs occur on 28 rows. An identical replay returned the original batch and preserved the row counts.

## Preview product images

Open **Admin → Staples catalog preview** with catalog staff or platform administrator access. Search by Staples SKU or product name to see the supplier image, order unit and pack quantity for each staged match. The preview loads images on demand from the supplier URLs in the workbook. Rows marked for deletion stay out of the preview. Multiple rows for a SKU remain visible for review by unit.

The preview reads the latest dated exhibit from private staging and displays partner cost in dollars rounded to the nearest cent. Rows with no price or a zero cost display the cost as unavailable. Storefront publication and supplier image rights checks remain separate from the preview.
