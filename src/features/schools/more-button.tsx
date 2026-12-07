import { Button } from "@/components/ui/button";

export function MoreButton({
  list,
}: {
  list: { hasMore: boolean; busy: boolean; more: () => void };
}) {
  if (!list.hasMore) return null;
  return (
    <div className="mt-6 flex justify-center">
      <Button variant="secondary" loading={list.busy} onClick={list.more}>
        Show more
      </Button>
    </div>
  );
}
