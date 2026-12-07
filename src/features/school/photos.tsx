import { fileUrl } from "@/features/evidence/upload";

/** A report's photos. Each file is served only to accounts that may open it. */
export function Photos({ photos }: { photos: { id: string; mediaType: string }[] }) {
  if (photos.length === 0) return null;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Photos">
      {photos.map((photo, i) => (
        <li key={photo.id}>
          <a
            href={fileUrl(photo.id)}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 items-center font-medium underline"
          >
            {photo.mediaType === "application/pdf" || photo.mediaType === "image/heic" ? (
              `Open file ${i + 1}`
            ) : (
              // A private file served only to this account; the image optimiser cannot read it.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={fileUrl(photo.id)}
                alt={`The problem, ${i + 1}`}
                loading="lazy"
                className="aspect-square w-full rounded-xl object-cover"
              />
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}
