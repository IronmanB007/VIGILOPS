"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { PriorityBadge, StatusBadge } from "@/components/shared/tags";
import { formatTime } from "@/lib/utils";
import { useVigilops } from "@/lib/vigilops-store";
import { TriangleAlert } from "lucide-react";

const LATEST_INCIDENT_COUNT = 5;

export function LatestIncidentsTable() {
  const { incidents } = useVigilops();
  const latestIncidents = [...incidents]
    .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))
    .slice(0, LATEST_INCIDENT_COUNT);

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-col gap-1">
          <CardTitle>Latest incidents</CardTitle>
          <CardDescription>The five most recently detected incidents</CardDescription>
        </div>
        <Button asChild variant="ghost" size="sm">
          <Link href="/incidents">View all incidents</Link>
        </Button>
      </CardHeader>

      {latestIncidents.length === 0 ? (
        <EmptyState icon={TriangleAlert} title="No incidents" description="New incidents will appear here when detected." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>Incident</TableHead>
              <TableHead>Priority</TableHead>
              <TableHead className="hidden md:table-cell">Status</TableHead>
              <TableHead className="text-right">Detected</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {latestIncidents.map((incident) => (
              <TableRow key={incident.id}>
                <TableCell className="font-mono text-xs text-muted-foreground">{incident.id}</TableCell>
                <TableCell className="max-w-xs">
                  <span className="line-clamp-1 font-medium text-foreground">{incident.title}</span>
                </TableCell>
                <TableCell>
                  <PriorityBadge priority={incident.priority} />
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <StatusBadge status={incident.status} />
                </TableCell>
                <TableCell className="text-right">
                  <time dateTime={incident.detectedAt} className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {formatTime(incident.detectedAt)}
                  </time>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
