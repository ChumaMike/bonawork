# Where photos and documents are kept

On the live site they must go to a **private Vercel Blob store**. Without one,
Vercel only has a temporary folder that is wiped without warning, so BonaWork
refuses uploads from real schools. The walk-through still
accepts sample photos.

## Set up the store (owner, about 10 minutes)

This changes your Vercel account and may cost money, so only the owner does it.
Check Blob prices on Vercel first.

1. Open a terminal in the project folder that is linked to the Vercel project.
2. Create the store in Cape Town and connect it to production only:

   ```bash
   vercel blob create-store bonawork-evidence --access private --region cpt1 --yes --environment production
   ```

   A store's region and its private setting cannot be changed later, so check
   both. If Vercel says `cpt1` is not available, stop and decide where the files
   may be kept (it is question 3 for the lawyer). Vercel's help accepts a region
   here, but we could not confirm in its documentation that Cape Town is offered
   for Blob.

3. Deploy again. A new setting only reaches a new deployment.

Connecting the store sets `BLOB_STORE_ID` (or `BLOB_READ_WRITE_TOKEN` on an
older kind of connection). BonaWork works with either. Never paste a token into
a file, a chat or an email.

The store is in Cape Town, but the app runs in the United States (`pdx1` in
`vercel.json`). A photo passes through there on its way in and out.

## Check that it works

```bash
curl -H "x-cron-secret: $CRON_SECRET" "https://<your-site>/api/health?deep=1"
```

This writes a small test file, reads it back and deletes it. You want:

- `"evidenceStore": "blob"`
- `"evidencePermanent": true`
- `"storageTest": "ok"`

Then upload one ordinary photo to a test repair at a real school, deploy again,
and open the photo. If it still opens, storage is permanent.

## The rules for a file

- One file per request, up to 4 MB. Vercel refuses any request over 4.5 MB. The
  phone makes photos smaller before sending them.
- The server removes location data from every photo. A photo it cannot read
  safely is refused. PDFs are stored as they were sent.
- An operator can remove a wrong file, with a written reason. The bytes are
  deleted; the fingerprint, the time and the fact that it was removed stay.
- `EVIDENCE_RETENTION_DAYS` sets how long files should be kept. The health check
  counts older ones. Nothing is deleted automatically.

## Your own server instead of Vercel

Set `EVIDENCE_STORAGE_DIR` to a folder on a disk that is kept and backed up, and
`EVIDENCE_DISK_IS_PERMANENT=true`. Vercel ignores the second setting.
