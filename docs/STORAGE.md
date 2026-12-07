# Where photos and documents are kept

On the live site they must go to a **private Vercel Blob store**. Without one,
Vercel only has a temporary folder that is wiped without warning, so BonaWork
refuses uploads from real schools. The walk-through still
accepts sample photos.

## The store

Created on 7 December 2026 with the owner's approval: `bonawork-evidence`,
private, Cape Town (`cpt1`), connected to the `bonawork` project in production
only. The site uses it from the first deployment that includes this code.

The account is on Vercel's free Hobby plan. Check the Blob limits there before
real schools join: the allowance is shared with the account's other stores.

To make it again, for example in a new account:

```bash
vercel storage create bonawork-evidence --type blob --access private --region cpt1
vercel storage connect bonawork-evidence --project bonawork --environment production --dry-run
vercel storage connect bonawork-evidence --project bonawork --environment production
```

Then deploy again: a new setting only reaches a new deployment. Connecting sets
`BLOB_STORE_ID`. There is no long-lived token to leak.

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
