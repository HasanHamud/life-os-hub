import { useState } from "react";
import {
  BookOpen, Briefcase, Bug, Camera, Code, FolderKanban, Globe, GraduationCap,
  HeartPulse, House, Laptop, Megaphone, Palette, PenLine, Plane, Rocket,
  ShoppingBag, Tag, Trash2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryMark, fromDateInput, targetIsPast } from "@/core/project-meta";
import { useStore } from "@/core/store";
import type { Milestone, Project, Sprint, Task } from "@/core/types";
import { fmt, projectHealth } from "@/core/utils";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  FolderKanban, Briefcase, Laptop, Rocket, Code2: Code, Palette, Megaphone, Bug,
  PenLine, Camera, Globe, House, GraduationCap, HeartPulse, ShoppingBag, Plane,
  BookOpen, Tag,
};

export function ProjectGlyph({ name, className }: { name?: string; className?: string }) {
  const Icon = ICONS[name ?? ""] ?? FolderKanban;
  return <Icon className={className} />;
}

export function CategoryChip({
  category, active, onClick, className,
}: {
  category: string;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const saved = useStore((s) => s.settings.projectCategories.find((item) => item.name === category));
  const mark = saved ?? categoryMark(category);
  const Icon = ICONS[mark.icon] ?? Tag;
  const classes = cn(
    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors",
    active ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground",
    onClick && !active && "hover:text-foreground",
    className,
  );
  const body = (
    <>
      <Icon className="h-3 w-3" style={{ color: mark.color }} />
      {category}
    </>
  );
  if (!onClick) return <span className={classes}>{body}</span>;
  return <button type="button" onClick={onClick} className={classes}>{body}</button>;
}

const HEALTH_STYLES = {
  on_track: "bg-success/15 text-success border-success/30",
  watch: "bg-warning/15 text-warning border-warning/30",
  at_risk: "bg-destructive/15 text-destructive border-destructive/30",
} as const;

export function HealthBadge({ tasks }: { tasks: Task[] }) {
  const { t } = useTranslation();
  const health = projectHealth(tasks);
  return (
    <span className={cn(
      "inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium",
      HEALTH_STYLES[health],
    )}>
      {t(`projects.health.${health}`)}
    </span>
  );
}

export function ProjectDates({ project, className }: { project: Project; className?: string }) {
  if (!project.startDate && !project.targetDate) return null;
  const late = targetIsPast(project.targetDate);
  return (
    <span className={cn("text-[11px] text-muted-foreground", className)}>
      {project.startDate ? fmt.date(project.startDate) : "—"}
      <span className="mx-1">→</span>
      <span className={late ? "text-destructive" : undefined}>
        {project.targetDate ? fmt.date(project.targetDate) : "—"}
      </span>
    </span>
  );
}

export function MilestoneList({
  milestones, onChange, sprints = [], canPlan = false,
}: {
  milestones: Milestone[];
  onChange: (next: Milestone[]) => void;
  sprints?: Sprint[];
  canPlan?: boolean;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");

  const add = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const when = fromDateInput(date);
    const now = Date.now();
    onChange([
      ...milestones,
      {
        id: crypto.randomUUID(),
        projectId: milestones[0]?.projectId ?? "",
        title: trimmed,
        date: when ?? undefined,
        done: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    setTitle("");
    setDate("");
  };

  const openSprints = sprints.filter((sprint) => sprint.status !== "closed");

  return (
    <div className="space-y-2">
      {milestones.length === 0 && (
        <p className="text-xs text-muted-foreground">{t("projects.noMilestones")}</p>
      )}
      {milestones.map((item) => {
        const sprint = sprints.find((candidate) => candidate.id === item.sprintId);
        return (
        <div key={item.id} className="flex flex-wrap items-center gap-2">
          <Checkbox
            checked={!!item.done}
            onCheckedChange={(checked) => {
              onChange(milestones.map((milestone) => (
                milestone.id === item.id ? { ...milestone, done: checked === true, updatedAt: Date.now() } : milestone
              )));
            }}
          />
          <span className={cn("min-w-0 flex-1 truncate text-sm", item.done && "text-muted-foreground line-through")}>
            {item.title}
          </span>
          {item.date && <span className="text-[11px] text-muted-foreground">{fmt.date(item.date)}</span>}
          {canPlan ? (
            <Select
              value={item.sprintId || "none"}
              onValueChange={(value) => {
                onChange(milestones.map((milestone) => (
                  milestone.id === item.id
                    ? { ...milestone, sprintId: value === "none" ? undefined : value, updatedAt: Date.now() }
                    : milestone
                )));
              }}
            >
              <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t("tasks.unscheduled")}</SelectItem>
                {openSprints.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>{candidate.name}</SelectItem>
                ))}
                {sprint && sprint.status === "closed" && (
                  <SelectItem value={sprint.id}>{sprint.name}</SelectItem>
                )}
              </SelectContent>
            </Select>
          ) : sprint ? (
            <span className="text-[11px] text-muted-foreground">{sprint.name}</span>
          ) : null}
          <button
            type="button"
            onClick={() => onChange(milestones.filter((milestone) => milestone.id !== item.id))}
            className="text-muted-foreground hover:text-destructive"
            aria-label={t("common.delete")}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
        );
      })}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }}
          placeholder={t("projects.milestoneTitle")}
        />
        <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="sm:w-40" />
        <Button type="button" variant="outline" onClick={add}>{t("common.add")}</Button>
      </div>
    </div>
  );
}
