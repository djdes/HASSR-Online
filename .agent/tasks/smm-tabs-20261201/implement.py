from pathlib import Path
import json

base = Path('src/app/root/max-channel')
p = base / 'max-channel-client.tsx'
s = p.read_text(encoding='utf-8')
s = s.replace('import { useRouter }', 'import { useTranslations } from "next-intl";\nimport { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";\nimport { OperationsPanel } from "./operations-panel";\nimport { useRouter }')
s = s.replace('  const router = useRouter();', '''  const router = useRouter();
  const t = useTranslations("smmWorkspace");
  const tabIds = ["plan", "composer", "campaigns", "media", "reports", "connections"] as const;
  type Tab = typeof tabIds[number];
  const [tab, setTab] = useState<Tab>("plan");
  function selectTab(value: string) {
    if (!tabIds.includes(value as Tab)) return;
    setTab(value as Tab);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${value}`);
  }
  useEffect(() => {
    const restore = () => {
      const value = window.location.hash.slice(1);
      setTab(tabIds.includes(value as Tab) ? value as Tab : "plan");
    };
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  function openComposer() {
    selectTab("composer");
    requestAnimationFrame(() => {
      composerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      textRef.current?.focus({ preventScroll: true });
    });
  }''', 1)
s = s.replace('    composerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });\n  }\n\n  async function publishExisting', '    openComposer();\n  }\n\n  async function publishExisting')
head = s.index('      <ConnectionCard', s.index('  const textLength'))
composer_start = s.index('      <div ref={composerRef}', head)
plan_start = s.index('      <section className={CARD}>', s.index('        </aside>', composer_start))
dialogs_start = s.index('      <ConfirmDialog', plan_start)
composer = s[composer_start:plan_start]
media_start = composer.index('          <MediaPicker ')
media_end = composer.index('\n', media_start)
media = composer[media_start:media_end].strip().replace('}}/>', 'openComposer();}} expanded/>')
composer = composer[:media_start] + '          <button type="button" className={BTN_OUTLINE} onClick={() => selectTab("media")}>{t("chooseMedia")}</button>' + composer[media_end:]
plan = s[plan_start:dialogs_start].replace('              composerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });', '              openComposer();')
connections = s[head:s.index('      {autoposts}', head)]
campaign = '<CampaignPanel section="{section}" channels={channels} text={draft.text} onText={(text) => patch({ text })} onEdit={startEdit} onImage={path=>patch({images:[path],media:[]})} />'
panels = '''      <Tabs value={tab} onValueChange={selectTab} className="min-w-0 gap-6">
        <div className="max-w-full overflow-x-auto pb-1">
          <TabsList aria-label={t("navigation")} className="h-auto min-w-max gap-1 rounded-2xl bg-[var(--app-veil)] p-1">
            {tabIds.map(id => <TabsTrigger key={id} value={id} className="min-h-11 flex-none rounded-xl px-4 text-[14px] data-[state=active]:bg-[#5566f6] data-[state=active]:text-white">{t(id)}</TabsTrigger>)}
          </TabsList>
        </div>
'''
for name, content in [
    ('plan', campaign.replace('{section}', 'calendar') + plan),
    ('composer', campaign.replace('{section}', 'editor') + composer),
    ('campaigns', campaign.replace('{section}', 'campaigns') + '{autoposts}'),
    ('media', media),
    ('reports', '<OperationsPanel section="reports" />'),
    ('connections', connections + '<OperationsPanel section="connections" />'),
]:
    panels += f'        <TabsContent value="{name}" forceMount className="space-y-6 data-[state=inactive]:hidden">\n{content}\n        </TabsContent>\n'
panels += '      </Tabs>\n\n'
s = s[:head] + panels + s[dialogs_start:]
s = s.replace('>SMM и каналы</h1>', '>{t("title")}</h1>')
start = s.index('          Один пост —')
end = s.index('\n        </p>', start)
s = s[:start] + '          {t("description")}' + s[end:]
p.write_text(s, encoding='utf-8')

p = base / 'campaign-panel.tsx'
s = p.read_text(encoding='utf-8')
s = s.replace('onImage }: { channels:', 'onImage, section = "all" }: { section?: "all" | "campaigns" | "editor" | "calendar"; channels:')
s = s.replace('  const t = useTranslations("smmCampaign"), locale = useLocale();', '  const t = useTranslations("smmCampaign"), locale = useLocale();\n  const workspace = useTranslations("smmWorkspace");')
s = s.replace('    let cancelled = false;\n    json(`/api/root/max-channel/campaigns?page=', '    if (section === "editor") return;\n    let cancelled = false;\n    json(`/api/root/max-channel/campaigns?page=')
s = s.replace('  }, [campaignPage, reload]);', '  }, [campaignPage, reload, section]);')
s = s.replace('    let cancelled = false;\n    const timer = setTimeout(() => {\n      json(`/api/root/max-channel/campaigns/calendar?', '    if (section !== "calendar" && section !== "all") return;\n    let cancelled = false;\n    const timer = setTimeout(() => {\n      json(`/api/root/max-channel/campaigns/calendar?')
s = s.replace('  }, [rangeStart, end, filters, page, reload]);', '  }, [rangeStart, end, filters, page, reload, section]);')
s = s.replace('    <h2 className="text-[22px] font-semibold">{t("title")}', '    <div hidden={section !== "campaigns" && section !== "all"} className="space-y-5">\n    <h2 className="text-[22px] font-semibold">{workspace("campaigns")}')
s = s.replace('    <h3 className="text-[18px] font-semibold">{t("ai")}', '    </div>\n    <div hidden={section !== "editor" && section !== "all"} className="space-y-3">\n    {section === "editor" && field("brief")}\n    <h3 className="text-[18px] font-semibold">{t("ai")}')
s = s.replace('    <h3 className="text-[18px] font-semibold">{t("calendar")}', '    </div>\n    <div hidden={section !== "calendar" && section !== "all"} className="space-y-5">\n    <h3 className="text-[18px] font-semibold">{t("calendar")}')
s = s.replace('  </section>;', '    </div>\n  </section>;')
p.write_text(s, encoding='utf-8')

p = base / 'operations-panel.tsx'
s = p.read_text(encoding='utf-8').replace('import { useState }', 'import { useTranslations } from "next-intl";\nimport { useState }')
s = s.replace('export function OperationsPanel() {', 'export function OperationsPanel({section = "all"}: {section?: "all" | "connections" | "reports"}) {\n  const t = useTranslations("smmWorkspace");')
s = s.replace('<h2 className="text-lg font-semibold">Подключения и результат SMM</h2>', '<h2 className="text-lg font-semibold">{t(section === "reports" ? "reports" : "connections")}</h2>\n    <div hidden={section === "reports"} className="space-y-3">')
s = s.replace('    <div className="flex flex-wrap items-center gap-2"><label>С ', '    </div>\n    <div hidden={section === "connections"} className="space-y-3">\n    <div className="flex flex-wrap items-center gap-2"><label>С ')
s = s.replace('  </section>;', '    </div>\n  </section>;')
p.write_text(s, encoding='utf-8')

p = base / 'media-picker.tsx'
s = p.read_text(encoding='utf-8').replace('({onSelect}:{onSelect:', '({onSelect, expanded = false}:{expanded?:boolean;onSelect:').replace('return <details className=', 'return <details open={expanded || undefined} className=')
p.write_text(s, encoding='utf-8')

p = base / 'page.tsx'
s = p.read_text(encoding='utf-8').replace('import { OperationsPanel } from "./operations-panel";\n', '').replace('          <OperationsPanel />\n', '').replace('namespaces={["smmCampaign"]}', 'namespaces={["smmCampaign", "smmWorkspace"]}')
s = s.replace('export const metadata = { title: "SMM и каналы" };', '''export async function generateMetadata() {
  const { getTranslations } = await import("next-intl/server");
  const t = await getTranslations("smmWorkspace");
  return { title: t("title") };
}''')
p.write_text(s, encoding='utf-8')

translations = {
 'ru': dict(title='СММ', description='Планируйте публикации, готовьте материалы и следите за результатами в одном месте.', navigation='Разделы СММ', plan='План', composer='Создать пост', campaigns='Кампании', media='Медиатека', reports='Отчёты', connections='Настройки каналов', chooseMedia='Выбрать из медиатеки'),
 'en': dict(title='SMM', description='Plan publications, prepare content and track results in one place.', navigation='SMM sections', plan='Plan', composer='Create post', campaigns='Campaigns', media='Media library', reports='Reports', connections='Channel settings', chooseMedia='Choose from media library'),
 'uz': dict(title='SMM', description='Nashrlarni rejalashtiring, materiallarni tayyorlang va natijalarni bir joyda kuzating.', navigation='SMM bo‘limlari', plan='Reja', composer='Post yaratish', campaigns='Kampaniyalar', media='Media kutubxona', reports='Hisobotlar', connections='Kanal sozlamalari', chooseMedia='Media kutubxonadan tanlash'),
}
for locale, values in translations.items():
 p = Path(f'src/i18n/messages/{locale}.json')
 s = p.read_text(encoding='utf-8')
 data = json.loads(s)
 def rename(obj):
  if isinstance(obj, dict):
   for key, value in obj.items():
    if key == 'maxChannel' and isinstance(value, str): obj[key] = values['title']
    else: rename(value)
 rename(data)
 data['smmWorkspace'] = values
 p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

