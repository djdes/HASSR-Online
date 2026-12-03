"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { AdStudio } from "./ad-studio";
import { DirectCampaigns } from "./direct-campaigns";
import { DirectStatsClient } from "@/app/root/yandex-direct/direct-stats-client";

export function DirectWorkspace({ today, canManage }: { today: string; canManage: boolean }) {
  const t = useTranslations("rootDirect.workspace");
  // Keep the editor mounted while switching tabs so unsaved copy is preserved.
  const [tab, setTab] = useState(canManage ? "create" : "campaigns");
  return <Tabs value={tab} onValueChange={setTab} className="space-y-5">
    <h1 className="text-2xl font-semibold">{t("title")}</h1>
    <TabsList aria-label={t("title")} className="h-auto flex-wrap">
      {canManage && <TabsTrigger value="create">{t("create")}</TabsTrigger>}
      <TabsTrigger value="campaigns">{t("campaigns")}</TabsTrigger>
      <TabsTrigger value="stats">{t("stats")}</TabsTrigger>
    </TabsList>
    {canManage && <TabsContent value="create" forceMount hidden={tab !== "create"}><AdStudio canManage={canManage} /></TabsContent>}
    <TabsContent value="campaigns"><DirectCampaigns canManage={canManage} /></TabsContent>
    <TabsContent value="stats"><DirectStatsClient today={today} /></TabsContent>
  </Tabs>;
}
