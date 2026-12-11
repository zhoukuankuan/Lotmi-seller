import { Construction } from 'lucide-react';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';

export function PhasePlaceholderPage({
  title,
  phase,
  description,
}: {
  title: string;
  phase: 2 | 3;
  description: string;
}) {
  return (
    <Card className="mx-auto mt-10 max-w-lg p-8 text-center">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
        <Construction className="h-5 w-5" />
      </div>
      <div className="mt-3 flex items-center justify-center gap-2">
        <h1 className="text-base font-semibold text-slate-900">{title}</h1>
        <Badge tone="blue">Phase {phase} 规划模块</Badge>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-slate-500">{description}</p>
    </Card>
  );
}
