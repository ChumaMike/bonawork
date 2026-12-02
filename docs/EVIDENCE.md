# Photos and documents on a repair

Every file is private, belongs to one repair, and is added by the person whose
job it is. Nothing is replaced or deleted through the application.

## What can be added, and by whom

| File                | Belongs to     | Added by                            |
| ------------------- | -------------- | ----------------------------------- |
| Problem photo       | the whole job  | the repair's school                 |
| Quotation           | the whole job  | the school, or the named contractor |
| Delivery evidence   | Check 1        | the contractor                      |
| Progress photo      | Check 1 or 2   | the contractor                      |
| Completion evidence | Check 2        | the contractor                      |
| Inspection evidence | Check 1 or 2   | the reviewer assigned to the repair |
| Payment document    | job or a check | the funder                          |

A community reporter's photos on a public report keep using
`POST /api/issues/:id/evidence`, as before.

The seat is checked the same way the money routes check it
(`requireCaseParty`), so a contractor cannot add inspection evidence and a
reviewer cannot add delivery evidence. The wall between the walk-through and
real work applies here too.

## Routes

- `GET /api/issues/:id/case-evidence`: the repair's files (no bytes) and what
  the caller may add.
- `POST /api/issues/:id/case-evidence`: multipart `document`, `milestone`
  (`0`, `1` or empty), optional `replaces`, and `evidence` files.
- `GET /api/evidence/:id/file`: the bytes.

Who may read: the repair's own school, the funder, contractor and reviewer
seated on that repair, and district or operator oversight. The reviewer does
not see payment documents. Everyone else is refused, including reviewers and
contractors working on other repairs. The public sees only that a file exists
on the repair's record, never the file.

## What the server records

- **Type and size.** JPEG, PNG, WebP, HEIC or PDF, 10 MB each. The type is read
  from the file's first bytes, not from its name.
- **Fingerprint.** The SHA-256 of the stored bytes. A file whose fingerprint is
  already on the repair is refused, so a retried upload never doubles up.
- **Version.** Each file gets the next number on its repair.
- **Time.** The server's clock at upload. The phone's clock is not trusted.
- **Who.** The account and its role. Other people see the public label
  ("Contractor C-F236"), never a name.
- **Record.** One `evidence_registered` entry in the repair's event history,
  with the fingerprint.

## Corrections

A wrong file is corrected by adding a new one that names it (`replaces`). Both
stay, each with its own version, fingerprint and time, and each shows the
other. Only the person who added a file can correct it, with the same kind of
file for the same check. There is no route that changes or deletes a file.

## On the phone

- "Take a photo" opens the camera; "Choose files" opens the gallery or files.
- JPEG, PNG and WebP photos above 600 KB are drawn down to 1920 pixels on the
  longest side and saved as JPEG before sending. The fingerprint is of the file
  that was sent. HEIC and PDF are sent as they are.
- If the connection drops, the page tries again after 2, 5 and 10 seconds, and
  waits for the phone to come back online first. If an earlier try did reach
  the server, the next one is told the file is already attached, and the page
  counts that as sent. After that the file stays in the list with "Try again".
- A refusal (wrong type, too large, not your seat) is shown and not retried.

## Where the files live

`createEvidenceStore` picks the store:

- `BLOB_READ_WRITE_TOKEN` set: a private Vercel Blob store. Files are read
  through the application only; there is no public address.
- otherwise: a folder on disk (`EVIDENCE_STORAGE_DIR`). On Vercel that folder
  is temporary and is lost when the instance is recycled, so it is **not**
  acceptable for a pilot. `/api/health` reports which one is in use.

## Not decided yet

These need the owner's decision before real schools use it. Until then the
code keeps everything and deletes nothing.

- **How long files are kept**, and what happens to them when a repair is
  closed, a school leaves or a person asks for their data to be removed.
- **Who may remove a file that should never have been uploaded** (a child's
  face, an ID document), how that is recorded, and whether the fingerprint
  stays in the history after the bytes are gone.
- **Location on photos.** Not collected. Photos keep whatever the phone wrote
  into them unless they are shrunk (drawing a photo down removes that data).
- **Linking fingerprints to the on-chain check.** The reviewer's signed
  checklist does not yet include the evidence fingerprints.
