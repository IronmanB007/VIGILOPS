import { PriorityBadge } from "@/components/shared/tags";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDuration } from "@/lib/utils";
import type { HistoricalIncident } from "@/types";

type HistoryTableProps = {
  items: HistoricalIncident[];
  onViewTimeline: (historyId: string) => void;
};

export function HistoryTable({ items, onViewTimeline }: HistoryTableProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Incident ID</TableHead>
          <TableHead>Name</TableHead>
          <TableHead className="hidden lg:table-cell">Category</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead className="hidden md:table-cell">Resolution status</TableHead>
          <TableHead className="hidden xl:table-cell">Assigned team</TableHead>
          <TableHead>Resolution time</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{item.id}</TableCell>
            <TableCell className="min-w-56 max-w-sm">
              <span className="line-clamp-2 font-medium text-foreground">{item.title}</span>
            </TableCell>
            <TableCell className="hidden text-muted-foreground lg:table-cell">{item.category}</TableCell>
            <TableCell>
              <PriorityBadge priority={item.priority} />
            </TableCell>
            <TableCell className="hidden text-muted-foreground md:table-cell">{item.resolutionStatus}</TableCell>
            <TableCell className="hidden text-muted-foreground xl:table-cell">{item.assignedTeam}</TableCell>
            <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
              {formatDuration(item.resolutionMinutes)}
            </TableCell>
            <TableCell>
              <time dateTime={item.resolvedAt} className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                {formatDate(item.resolvedAt)}
              </time>
            </TableCell>
            <TableCell className="text-right">
              <Button
                variant="outline"
                size="sm"
                onClick={() => onViewTimeline(item.id)}
                aria-label={`View timeline for ${item.id}`}
              >
                View timeline
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
