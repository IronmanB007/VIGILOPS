import type { CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PriorityBadge, StatusBadge } from "@/components/shared/tags";
import { formatDateTime } from "@/lib/utils";
import type { Incident } from "@/types";

type IncidentsTableProps = {
  incidents: Incident[];
  onViewDetails: (incidentId: string) => void;
};

export function IncidentsTable({ incidents, onViewDetails }: IncidentsTableProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Incident ID</TableHead>
          <TableHead>Incident title</TableHead>
          <TableHead className="hidden lg:table-cell">Category</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead className="hidden md:table-cell">Affected service</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Detected</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {incidents.map((incident, index) => (
          <TableRow
            key={incident.id}
            className="vigilops-row-enter"
            style={{ "--row-index": index } as CSSProperties}
          >
            <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{incident.id}</TableCell>
            <TableCell className="min-w-56 max-w-sm">
              <span className="line-clamp-2 font-medium text-foreground">{incident.title}</span>
            </TableCell>
            <TableCell className="hidden text-muted-foreground lg:table-cell">{incident.category}</TableCell>
            <TableCell>
              <PriorityBadge priority={incident.priority} />
            </TableCell>
            <TableCell className="hidden text-muted-foreground md:table-cell">{incident.service}</TableCell>
            <TableCell>
              <StatusBadge status={incident.status} />
            </TableCell>
            <TableCell>
              <time dateTime={incident.detectedAt} className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                {formatDateTime(incident.detectedAt)}
              </time>
            </TableCell>
            <TableCell className="text-right">
              <Button variant="outline" size="sm" onClick={() => onViewDetails(incident.id)} aria-label={`View details for ${incident.id}`}>
                View details
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
