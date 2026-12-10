import { useTranslation } from "react-i18next";
import { SIZES, sizeFor } from "@/core/sprints";
import { cn } from "@/lib/utils";

export function SizePicker({
  value, onChange,
}: {
  value: number | null;
  onChange: (points: number | null) => void;
}) {
  const { t } = useTranslation();
  const current = sizeFor(value);
  const chip = (active: boolean) => cn(
    "rounded-md border px-2 py-1 text-xs transition-colors",
    active ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted/60",
  );
  return (
    <div className="flex flex-wrap gap-1">
      <button type="button" className={chip(!current)} onClick={() => onChange(null)}>
        {t("sizes.none")}
      </button>
      {SIZES.map((size) => (
        <button
          key={size.key}
          type="button"
          title={t("sizes.hint", { size: t(`sizes.${size.key}`), count: size.points })}
          className={chip(current?.key === size.key)}
          onClick={() => onChange(size.points)}
        >
          {t(`sizes.${size.key}`)}
        </button>
      ))}
    </div>
  );
}

export function SizeBadge({ points, className }: { points?: number | null; className?: string }) {
  const { t } = useTranslation();
  const size = sizeFor(points);
  if (!size) return null;
  return (
    <span
      title={t(`sizes.${size.key}`)}
      className={cn("rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground", className)}
    >
      {size.short}
    </span>
  );
}

export function useSizeLabel() {
  const { t } = useTranslation();
  return (points?: number | null) => {
    const size = sizeFor(points);
    return size ? t(`sizes.${size.key}`) : null;
  };
}
