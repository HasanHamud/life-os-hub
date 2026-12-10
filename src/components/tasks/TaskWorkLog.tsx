import { useRef, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { personName, usePeople } from "@/core/people";
import { authState, subscribeAuth } from "@/core/session";
import { useStore } from "@/core/store";
import { formatWhen } from "@/core/utils";
import { cn } from "@/lib/utils";

function parseDay(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

function hoursFromMinutes(minutes: number) {
  return String(Math.round((minutes / 60) * 100) / 100);
}

export function TaskWorkLog({ taskId }: { taskId: string }) {
  const { t } = useTranslation();
  const people = usePeople();
  const me = useSyncExternalStore(subscribeAuth, () => authState().user);
  const { workLogs, logs, upsertWorkLog, deleteWorkLog } = useStore();
  const today = format(new Date(), "yyyy-MM-dd");
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef(editingId);
  editingIdRef.current = editingId;
  const [date, setDate] = useState(today);
  const [content, setContent] = useState("");
  const [hours, setHours] = useState("");

  const entries = workLogs
    .filter((entry) => entry.taskId === taskId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const timed = entries.filter((entry) => entry.minutes != null);
  const totalMinutes = timed.reduce((sum, entry) => sum + (entry.minutes || 0), 0);
  const totalHours = hoursFromMinutes(totalMinutes);
  const mentions = logs
    .filter((entry) => (entry.relatedTaskIds ?? []).includes(taskId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  const reset = () => {
    setEditingId(null);
    setDate(today);
    setContent("");
    setHours("");
  };

  const edit = (id: string) => {
    const entry = entries.find((item) => item.id === id);
    if (!entry) return;
    setEditingId(entry.id);
    setDate(entry.date);
    setContent(entry.content);
    setHours(entry.minutes == null ? "" : hoursFromMinutes(entry.minutes));
  };

  const save = async () => {
    const text = content.trim();
    if (!text) return;
    const parsed = hours.trim() === "" ? null : Number(hours);
    if (parsed != null && (!Number.isFinite(parsed) || parsed < 0)) {
      toast.error(t("tasks.workLog.hoursInvalid"));
      return;
    }
    try {
      await upsertWorkLog({
        ...(editingId ? { id: editingId } : {}),
        taskId,
        date,
        content: text,
        minutes: parsed == null ? null : Math.round(parsed * 60),
      });
      reset();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("tasks.workLog.saveFailed"));
    }
  };

  const remove = (id: string) => {
    toast(t("tasks.workLog.deleteAsk"), {
      id: `delete-work-log-${id}`,
      duration: Infinity,
      action: {
        label: t("common.delete"),
        onClick: async () => {
          try {
            await deleteWorkLog(id);
            if (editingIdRef.current === id) reset();
          } catch (error) {
            toast.error(error instanceof Error ? error.message : t("tasks.workLog.saveFailed"));
          }
        },
      },
      cancel: { label: t("common.cancel"), onClick: () => {} },
    });
  };

  return (
    <section className="mt-6 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <h2 className="text-sm font-semibold">{t("tasks.workLog.title")}</h2>
        <div className="text-[11px] text-muted-foreground tabular-nums">
          {entries.length}
          {timed.length > 0 && <span> · {t("tasks.workLog.total", { count: totalHours })}</span>}
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground mb-4">{t("tasks.workLog.help")}</p>

      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
        {editingId ? t("tasks.workLog.edit") : t("tasks.workLog.new")}
      </div>
      <div className="grid sm:grid-cols-[1fr_140px] gap-3">
        <div>
          <Label className="text-xs" htmlFor="work-log-date">{t("tasks.workLog.date")}</Label>
          <Input id="work-log-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div>
          <Label className="text-xs" htmlFor="work-log-hours">{t("tasks.workLog.hours")}</Label>
          <Input
            id="work-log-hours"
            type="number"
            min={0}
            step={0.25}
            value={hours}
            onChange={(event) => setHours(event.target.value)}
            placeholder={t("tasks.workLog.hoursPh")}
          />
        </div>
      </div>
      <Textarea
        value={content}
        onChange={(event) => setContent(event.target.value)}
        rows={4}
        placeholder={t("tasks.workLog.placeholder")}
        className="mt-3 resize-none"
      />
      <div className="flex justify-end gap-2 mt-3">
        {editingId && (
          <Button type="button" variant="ghost" onClick={reset}>{t("common.cancel")}</Button>
        )}
        <Button type="button" onClick={save} disabled={!content.trim() || !date}>
          {editingId ? t("tasks.workLog.update") : t("tasks.workLog.add")}
        </Button>
      </div>

      <div className="space-y-3 mt-5">
        {entries.length === 0 && (
          <div className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            {t("tasks.workLog.empty")}
          </div>
        )}
        {entries.map((entry) => {
          const author = entry.authorId && entry.authorId !== me?.id
            ? personName(people, entry.authorId) || t("tasks.unknownUser")
            : "";
          return (
            <article
              key={entry.id}
              className={cn("rounded-xl border p-4", editingId === entry.id && "border-primary")}
            >
              <div className="flex items-start justify-between gap-3 mb-2">
                <div className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  {formatWhen(parseDay(entry.date), "EEE, MMM d, yyyy")}
                  {entry.minutes != null && <span> · {t("tasks.workLog.total", { count: hoursFromMinutes(entry.minutes) })}</span>}
                  {author && <span> · {t("tasks.workLog.by", { name: author })}</span>}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => edit(entry.id)}
                    className="text-muted-foreground hover:text-foreground p-1"
                    aria-label={t("tasks.workLog.edit")}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(entry.id)}
                    className="text-muted-foreground hover:text-destructive p-1"
                    aria-label={t("tasks.workLog.delete")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-sm whitespace-pre-wrap">{entry.content}</p>
            </article>
          );
        })}
      </div>

      <div className="mt-6 border-t pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
          {t("tasks.workLog.fromJournal")}
        </h3>
        {mentions.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("tasks.workLog.fromJournalEmpty")}</p>
        )}
        <div className="space-y-2">
          {mentions.map((entry) => (
            <article key={entry.id} className="rounded-lg border px-3 py-2">
              <div className="flex items-center justify-between gap-3 mb-1">
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  {formatWhen(parseDay(entry.date), "EEE, MMM d, yyyy")}
                </span>
                <Link
                  to="/journal"
                  search={{ day: entry.date }}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {t("tasks.workLog.openDay")}
                </Link>
              </div>
              <p className="text-sm whitespace-pre-wrap line-clamp-4">{entry.content}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
