import { Card } from "../ui";

export function PlaceholderPanel({ id }: { id: string }) {
  return (
    <Card title={id.replace(/[_-]/g, " ").replace(/^\w/, (c) => c.toUpperCase())}>
      <p className="text-sm text-muted">This panel is declared in the role manifest and will be built later.</p>
    </Card>
  );
}
