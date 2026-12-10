import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { PageContainer, PageHeader } from "@/components/layout/PageHeader";
import { SprintDesk, SprintVelocity, useCanPlan } from "@/components/sprints/SprintDesk";
import i18n from "@/core/i18n";

export const Route = createFileRoute("/sprints")({
  head: () => ({
    meta: [
      { title: i18n.t("meta.sprints") },
      { name: "description", content: i18n.t("meta.sprintsDesc") },
    ],
  }),
  component: SprintsPage,
});

function SprintsPage() {
  const { t } = useTranslation();
  const canPlan = useCanPlan();
  return (
    <PageContainer>
      <PageHeader title={t("sprints.title")} description={t("sprints.pageHelp")} />
      {canPlan && (
        <div className="mb-4">
          <SprintVelocity />
        </div>
      )}
      <SprintDesk />
    </PageContainer>
  );
}
