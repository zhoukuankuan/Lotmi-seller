import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { PageLayout } from '@/shared/ui/PageLayout';

export function PhasePlaceholderPage({
  title,
  phase,
  description,
}: {
  title: string;
  phase: number;
  description: string;
}) {
  return (
    <PageLayout title={title}>
      <Card className="p-8 text-center">
        <Badge tone="neutral">Phase {phase}</Badge>
        <h2 className="mt-3 text-base font-semibold text-foreground">{title}（规划中）</h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs text-muted-foreground">{description}</p>
      </Card>
    </PageLayout>
  );
}
