import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useSyncExternalStore } from "react";
import { useStore } from "@/core/store";
import { PageContainer, PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { projectProgress, fmt } from "@/core/utils";
import { personName, usePeople } from "@/core/people";
import { authState, subscribeAuth, viewUserId } from "@/core/session";
import { Layers, Pin, Plus, Trash2 } from "lucide-react";
import type { Milestone, Project } from "@/core/types";
import { DEFAULT_PROJECT_ICON, PROJECT_COLORS, PROJECT_ICON_NAMES, fromDateInput, toDateInput } from "@/core/project-meta";
import { CategoryChip, HealthBadge, MilestoneList, ProjectDates, ProjectGlyph } from "@/components/projects/ProjectMarks";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import i18n from "@/core/i18n";
import { toast } from "sonner";

function assignedIds(project: Project, selfId?: string) {
  if (project.memberIds) return project.memberIds;
  if (project.managerId && project.managerId !== selfId) return [project.managerId];
  return [];
}

export const Route = createFileRoute("/projects")({
  head: () => ({ meta: [
    { title: i18n.t("meta.projects") },
    { name: "description", content: "Group tasks under projects, track progress and feature breakdown." },
  ]}),
  component: ProjectsPage,
});

function ProjectsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const people = usePeople();
  const me = useSyncExternalStore(subscribeAuth, () => authState().user);
  const { projects, tasks, settings, upsertProject, deleteProject } = useStore();
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const savedNames = new Set(settings.projectCategories.map((item) => item.name.toLowerCase()));
  const extraCategories = Array.from(new Set(
    projects.map((p) => p.category).filter((name): name is string => !!name && !savedNames.has(name.toLowerCase())),
  ));
  const allCategories = [...settings.projectCategories.map((item) => item.name), ...extraCategories];
  const visibleProjects = projects.filter((p) => {
    if (showArchived ? !p.archived : p.archived) return false;
    if (categoryFilter && (p.category ?? "") !== categoryFilter) return false;
    return true;
  }).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));

  return (
    <PageContainer>
      <PageHeader
        title={t("projects.title")}
        description="Initiatives that group related tasks. Each shows progress and a task tree."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setManaging(true)}>
              <Layers className="h-4 w-4 me-1" /> {t("projects.manageCategories")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowArchived(!showArchived)}>
              {showArchived ? "Active" : t("common.archived")}
            </Button>
            <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4 me-1" /> {t("projects.new")}</Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-1.5 mb-4">
        <button onClick={() => setCategoryFilter("")}
          className={cn("text-[11px] px-2.5 py-1 rounded-full border transition-colors",
            categoryFilter === "" ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
          {t("common.all")}
        </button>
        {allCategories.map((c) => (
          <CategoryChip key={c} category={c} active={categoryFilter === c}
            onClick={() => setCategoryFilter(categoryFilter === c ? "" : c)} />
        ))}
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        {visibleProjects.map((p) => {
          const pct = projectProgress(p.id, tasks);
          const linked = tasks.filter((task) => task.projectId === p.id);
          const total = linked.length;
          const done = linked.filter((task) => task.status === "done").length;
          const names = assignedIds(p, me?.id).map((id) => personName(people, id) || t("common.unknown"));
          const ownerId = (p as Project & { userId?: string }).userId;
          const canEdit = me?.role === "admin" || !ownerId || ownerId === me?.id;
          const tint = p.color || "#d4a574";
          const visibleTasks = tasks.filter((task) => task.projectId === p.id && !task.archived);
          return (
            <div key={p.id}
              onClick={() => navigate({ to: "/projects/$projectId", params: { projectId: p.id } })}
              className="rounded-xl border bg-card p-5 cursor-pointer hover:border-primary/40 transition-all hover:shadow-soft">
              <div className="flex items-start justify-between mb-3 gap-2">
                <div className="h-10 w-10 rounded-lg grid place-items-center" style={{ backgroundColor: `${tint}25`, color: tint }}>
                  <ProjectGlyph name={p.icon} className="h-5 w-5" />
                </div>
                <div className="flex items-center gap-2">
                  <HealthBadge tasks={visibleTasks} />
                  {canEdit && (
                    <button
                      type="button"
                      title={p.pinned ? t("projects.unpin") : t("projects.pin")}
                      onClick={(e) => { e.stopPropagation(); void upsertProject({ id: p.id, pinned: !p.pinned }); }}
                      className={cn("text-muted-foreground hover:text-foreground", p.pinned && "text-primary")}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {canEdit && (
                    <button onClick={(e) => { e.stopPropagation(); setEditing(p.id); }}
                      className="text-xs text-muted-foreground hover:text-foreground">{t("projects.edit")}</button>
                  )}
                </div>
              </div>
              <div className="text-base font-semibold mb-1">{p.name}</div>
              {(p.category || names.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {p.category && <CategoryChip category={p.category} className="px-1.5 py-0.5 text-[10px]" />}
                  {names.length > 0 && (
                    <span className="text-[10px] text-muted-foreground truncate">{names.join(", ")}</span>
                  )}
                </div>
              )}
              {p.description && <p className="text-xs text-muted-foreground line-clamp-2 mb-3">{p.description}</p>}
              <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1.5">
                <span>{done} / {total} tasks</span>
                <span className="tabular-nums">{pct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div className="h-full transition-all" style={{ width: `${pct}%`, backgroundColor: tint }} />
              </div>
              <ProjectDates project={p} className="mt-3 block" />
              <div className="text-[10px] text-muted-foreground mt-3">{t("projects.created", { date: fmt.date(p.createdAt) })}</div>
            </div>
          );
        })}

        {visibleProjects.length === 0 && (
          <div className="col-span-full text-center py-16 text-sm text-muted-foreground">
            {showArchived ? "No archived projects." : 'No projects yet. Click "New Project" to start.'}
          </div>
        )}
      </div>

      <CategoriesDialog
        open={managing}
        onOpenChange={setManaging}
        onRenamed={(from, to) => setCategoryFilter((current) => current === from ? to : current)}
        onRemoved={(name) => setCategoryFilter((current) => current === name ? "" : current)}
      />

      <ProjectDialog open={creating || !!editing}
        projectId={editing}
        onOpenChange={(v) => { if (!v) { setCreating(false); setEditing(null); } }}
        onSubmit={async (data) => {
          const { milestones: next, ...rest } = data;
          const saved = await upsertProject({
            id: editing ?? undefined,
            ...rest,
            managerId: me?.role === "admin" ? me.id : undefined,
          });
          if (next) {
            await useStore.getState().replaceProjectMilestones(
              saved.id,
              next.map((item) => ({ ...item, projectId: saved.id })),
            );
          }
          setCreating(false); setEditing(null);
        }}
        onDelete={editing ? async () => { await deleteProject(editing); setEditing(null); } : undefined}
      />

    </PageContainer>
  );
}

function CategoriesDialog({
  open, onOpenChange, onRenamed, onRemoved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed: (from: string, to: string) => void;
  onRemoved: (name: string) => void;
}) {
  const { t } = useTranslation();
  const categories = useStore((s) => s.settings.projectCategories);
  const projects = useStore((s) => s.projects);
  const addProjectCategory = useStore((s) => s.addProjectCategory);
  const renameProjectCategory = useStore((s) => s.renameProjectCategory);
  const removeProjectCategory = useStore((s) => s.removeProjectCategory);
  const me = useSyncExternalStore(subscribeAuth, () => authState().user);
  const readOnly = useSyncExternalStore(subscribeAuth, () => !!viewUserId());
  const canRenameManaged = !readOnly && me?.role === "admin";
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  useEffect(() => {
    if (!open) {
      setDraft("");
      setEditing(null);
      setEditValue("");
    }
  }, [open]);

  const add = async () => {
    const name = draft.trim();
    if (!name) {
      toast.error(t("projects.categoryNameRequired"));
      return;
    }
    if (categories.some((item) => item.managed && item.name.toLowerCase() === name.toLowerCase())) {
      toast.error(t("projects.categoryReserved"));
      return;
    }
    const added = await addProjectCategory(name);
    if (!added) {
      toast.error(t("projects.categoryExists"));
      return;
    }
    setDraft("");
  };

  const commitRename = async (from: string) => {
    const next = editValue.trim();
    if (!next) {
      toast.error(t("projects.categoryNameRequired"));
      return;
    }
    if (next === from) {
      setEditing(null);
      return;
    }
    const source = categories.find((item) => item.name === from);
    const reserved = categories.some((item) => item.managed && item.name.toLowerCase() === next.toLowerCase());
    if (source?.managed && !canRenameManaged) return;
    if (!source?.managed && reserved) {
      toast.error(t("projects.categoryReserved"));
      return;
    }
    const renamed = await renameProjectCategory(from, next);
    if (!renamed) {
      toast.error(t("projects.categoryExists"));
      return;
    }
    onRenamed(from, next);
    setEditing(null);
  };

  const remove = async (name: string) => {
    const owner = viewUserId() || me?.id;
    const count = projects.filter((project) => project.category === name && project.userId === owner).length;
    const message = count > 0
      ? t("projects.confirmDeleteCategoryUsed", { name, count })
      : t("projects.confirmDeleteCategory", { name });
    if (!confirm(message)) return;
    await removeProjectCategory(name);
    onRemoved(name);
    if (editing === name) setEditing(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto"
        onEscapeKeyDown={(event) => {
          if (!editing) return;
          event.preventDefault();
          setEditing(null);
        }}
      >
        <DialogHeader><DialogTitle>{t("projects.manageCategories")}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">
          {readOnly
            ? t("projects.categoriesReadOnly")
            : me?.role === "admin"
              ? t("projects.manageCategoriesManager")
              : t("projects.manageCategoriesHelp")}
        </p>
        {!readOnly && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("projects.customCategory")}
            aria-label={t("common.category")}
          />
          <Button type="submit"><Plus className="h-4 w-4 me-1" />{t("common.add")}</Button>
        </form>}
        <div className="space-y-2">
          {categories.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("projects.noCategories")}</p>
          )}
          {categories.map((item) => (
            <div key={item.name} className="flex items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {editing === item.name ? (
                  <Input
                    value={editValue}
                    autoFocus
                    aria-label={t("projects.rename")}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); void commitRename(item.name); }
                      if (e.key === "Escape") setEditing(null);
                    }}
                  />
                ) : (
                  <CategoryChip category={item.name} />
                )}
                {item.managed && !canRenameManaged && (
                  <span className="text-[11px] text-muted-foreground">{t("projects.setByManager")}</span>
                )}
              </div>
              {!readOnly && (item.managed ? canRenameManaged : true) && (
                editing === item.name ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => { void commitRename(item.name); }}>
                    {t("common.save")}
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(item.name); setEditValue(item.name); }}>
                    {t("projects.rename")}
                  </Button>
                )
              )}
              {!readOnly && !item.managed && (
                <Button type="button" size="sm" variant="ghost" className="text-destructive" aria-label={t("projects.delete")} onClick={() => { void remove(item.name); }}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProjectDialog({
  open, onOpenChange, projectId, onSubmit, onDelete,
}: {
  open: boolean; onOpenChange: (v: boolean) => void; projectId: string | null;
  onSubmit: (d: {
    name: string;
    description?: string;
    color?: string;
    icon?: string;
    category?: string | null;
    memberIds?: string[];
    startDate?: number | null;
    targetDate?: number | null;
    milestones?: Milestone[];
  }) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const project = useStore((s) => projectId ? s.projects.find((p) => p.id === projectId) : undefined);
  const projectCategories = useStore((s) => s.settings.projectCategories);
  const people = usePeople();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState("#d4a574");
  const [icon, setIcon] = useState(DEFAULT_PROJECT_ICON);
  const [category, setCategory] = useState<string>("");
  const [customCat, setCustomCat] = useState("");
  const [start, setStart] = useState("");
  const [target, setTarget] = useState("");
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const me = useSyncExternalStore(subscribeAuth, () => authState().user);
  const viewingOther = useSyncExternalStore(subscribeAuth, () => !!viewUserId());
  const sprints = useStore((s) => s.sprints);
  const canPlan = me?.role === "admin" && !viewingOther;
  const [memberIds, setMemberIds] = useState<string[]>([]);

  // Re-sync on open change
  useEffect(() => {
    if (open) {
      setName(project?.name ?? "");
      setDescription(project?.description ?? "");
      setColor(project?.color ?? "#d4a574");
      setIcon(project?.icon || DEFAULT_PROJECT_ICON);
      setCategory(project?.category ?? "");
      setStart(toDateInput(project?.startDate));
      setTarget(toDateInput(project?.targetDate));
      setMilestones(projectId ? useStore.getState().milestones.filter((item) => item.projectId === projectId) : []);
      setMemberIds(project ? assignedIds(project, me?.id) : []);
    } else {
      setName("");
      setDescription("");
      setColor("#d4a574");
      setIcon(DEFAULT_PROJECT_ICON);
      setCategory("");
      setStart("");
      setTarget("");
      setMilestones([]);
      setMemberIds([]);
    }
  }, [open, project, me?.id]);

  const isListed = !category || projectCategories.some((item) => item.name === category);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{projectId ? "Edit Project" : t("projects.new")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label className="text-xs">{t("common.name")}</Label><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
          <div><Label className="text-xs">{t("common.description")}</Label><Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          {me?.role === "admin" && (
            <div>
              <Label className="text-xs">{t("projects.members")}</Label>
              <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
                {people.filter((person) => person.id !== me.id).map((person) => {
                  const on = memberIds.includes(person.id);
                  return (
                    <label key={person.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={on}
                        onCheckedChange={(checked) => {
                          setMemberIds(checked ? [...memberIds, person.id] : memberIds.filter((id) => id !== person.id));
                        }}
                      />
                      {person.name}
                    </label>
                  );
                })}
                {people.filter((person) => person.id !== me.id).length === 0 && (
                  <p className="text-xs text-muted-foreground">{t("projects.noMembers")}</p>
                )}
              </div>
            </div>
          )}
          <div>
            <Label className="text-xs">{t("common.category")}</Label>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {projectCategories.map((item) => (
                <CategoryChip key={item.name} category={item.name} active={category === item.name}
                  onClick={() => { setCategory(item.name); setCustomCat(""); }} />
              ))}
              <button type="button" onClick={() => { setCategory(customCat || "custom"); }}
                className={cn("text-[11px] px-2.5 py-1 rounded-full border transition-colors",
                  !isListed ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                {t("projects.custom")}
              </button>
              <button type="button" onClick={() => { setCategory(""); setCustomCat(""); }}
                className={cn("text-[11px] px-2.5 py-1 rounded-full border transition-colors",
                  category === "" ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                {t("common.none")}
              </button>
            </div>
            {!isListed && (
              <Input className="mt-2" placeholder={t("projects.customCategory")}
                value={customCat || category}
                onChange={(e) => { setCustomCat(e.target.value); setCategory(e.target.value); }} />
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">{t("projects.start")}</Label>
              <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">{t("projects.target")}</Label>
              <Input type="date" value={target} onChange={(e) => setTarget(e.target.value)} />
            </div>
          </div>
          <div><Label className="text-xs">{t("common.color")}</Label>
            <div className="flex flex-wrap gap-2 mt-1">
              {PROJECT_COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setColor(c)}
                  className={`h-8 w-8 rounded-md ${color.toLowerCase() === c.toLowerCase() ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`}
                  style={{ backgroundColor: c }} />
              ))}
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-8 w-10 rounded cursor-pointer bg-transparent" />
            </div>
          </div>
          <div>
            <Label className="text-xs">{t("projects.icon")}</Label>
            <div className="mt-1 grid grid-cols-8 gap-1.5">
              {PROJECT_ICON_NAMES.map((name) => (
                <button key={name} type="button" onClick={() => setIcon(name)}
                  className={cn(
                    "grid h-8 w-8 place-items-center rounded-md border",
                    icon === name ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground",
                  )}
                  style={icon === name ? { color } : undefined}>
                  <ProjectGlyph name={name} className="h-4 w-4" />
                </button>
              ))}
            </div>
          </div>
          <div>
            <Label className="text-xs">{t("projects.milestones")}</Label>
            <div className="mt-1">
              <MilestoneList milestones={milestones} sprints={sprints} canPlan={canPlan} onChange={setMilestones} />
            </div>
          </div>
        </div>
        <DialogFooter>
          {onDelete && <Button variant="ghost" className="mr-auto text-destructive" onClick={onDelete}><Trash2 className="h-4 w-4 me-1" />{t("projects.delete")}</Button>}
          {project && (
            <Button
              variant="outline"
              onClick={async () => {
                await useStore.getState().upsertProject({ id: project.id, archived: !project.archived });
                onOpenChange(false);
              }}
            >
              {project.archived ? t("common.unarchive") : t("common.archive")}
            </Button>
          )}
          <Button variant="outline" onClick={() => { onOpenChange(false); setName(""); }}>{t("common.cancel")}</Button>
          <Button onClick={async () => {
            await onSubmit({
              name,
              description,
              color,
              icon,
              category: category.trim() ? category.trim() : null,
              memberIds: me?.role === "admin" ? memberIds : undefined,
              startDate: fromDateInput(start),
              targetDate: fromDateInput(target),
              milestones: milestones.map((item) => ({ ...item, title: item.title.trim() })).filter((item) => item.title),
            });
            setName(""); setCategory(""); setCustomCat(""); setMemberIds([]);
          }}>
            {projectId ? t("common.save") : t("common.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
