"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { Button, Card, IconButton, Input, Kbd, Segmented, Select, Switch, Textarea, useToast } from "@/components/ui/kit";
import { COMPANION_EXAMPLES, COMPANION_STYLE_OPTIONS } from "@/lib/companion-style";
import { useLocale, useT } from "@/lib/i18n";
import { saveCompanion, useCompanionSettings } from "@/lib/ui/companion-store";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[12.5px] font-medium text-ink-2">{label}</p>
      {children}
      {hint ? <p className="text-[11.5px] leading-4 text-ink-3">{hint}</p> : null}
    </div>
  );
}

/** 设置 · 伴写：开关、读多少上文、写多长、多快出现、什么风格。与写作台共用同一份本机设置。 */
export function CompanionSection() {
  const tr = useT();
  const locale = useLocale();
  const settings = useCompanionSettings();
  const { toast } = useToast();
  const [presetName, setPresetName] = React.useState("");

  const savePreset = () => {
    const name = presetName.trim();
    const text = settings.customStyle.trim();
    if (!name || !text) return;
    const existing = settings.presets.find((preset) => preset.name === name);
    const presets = existing
      ? settings.presets.map((preset) => (preset.id === existing.id ? { ...preset, text } : preset))
      : [...settings.presets, { id: `p-${Date.now().toString(36)}`, name, text }].slice(-12);
    saveCompanion({ presets });
    setPresetName("");
    toast({ title: tr("预设已保存") });
  };

  const removePreset = (id: string) => {
    saveCompanion({ presets: settings.presets.filter((preset) => preset.id !== id) });
  };

  const shortcuts: Array<[string, string]> = [
    ["Tab", tr("接受续写并写入正文")],
    ["Esc", tr("忽略这段续写")],
    ["Alt+B", tr("开关伴写")],
    ["Alt+J", tr("打开右侧 AI 面板")],
  ];

  const styleOptions = COMPANION_STYLE_OPTIONS.map((option) => ({ value: option.value, label: tr(option.label) }));
  const styleHint = COMPANION_STYLE_OPTIONS.find((option) => option.value === settings.style)?.hint;

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-4">
        <Switch
          checked={settings.enabled}
          onChange={(value) => saveCompanion({ enabled: value })}
          label={tr("开启行内伴写")}
          hint={tr("停笔片刻后，光标后浮出浅灰续写；不用写提示词。")}
        />
        <div className="grid gap-4 @min-[560px]:grid-cols-3">
          <Field label={tr("上文范围")} hint={tr("读光标前多少字，用来判断场景、人物和语气。")}>
            <Segmented
              size="sm"
              value={String(settings.contextChars)}
              onChange={(value) => saveCompanion({ contextChars: Number(value) })}
              options={[
                { value: "600", label: tr("600 字") },
                { value: "1200", label: tr("1200 字") },
                { value: "2000", label: tr("2000 字") },
                { value: "3500", label: tr("3500 字") },
              ]}
            />
          </Field>
          <Field label={tr("续写长度")} hint={tr("一次最多写多少字，短一点更可控。")}>
            <Segmented
              size="sm"
              value={String(settings.suggestionChars)}
              onChange={(value) => saveCompanion({ suggestionChars: Number(value) })}
              options={[
                { value: "40", label: tr("40 字") },
                { value: "80", label: tr("80 字") },
                { value: "140", label: tr("140 字") },
                { value: "200", label: tr("200 字") },
              ]}
            />
          </Field>
          <Field label={tr("出现时机")} hint={tr("停笔多久后请求续写。")}>
            <Segmented
              size="sm"
              value={String(settings.pauseMs)}
              onChange={(value) => saveCompanion({ pauseMs: Number(value) })}
              options={[
                { value: "600", label: tr("0.6 秒") },
                { value: "900", label: tr("0.9 秒") },
                { value: "1500", label: tr("1.5 秒") },
              ]}
            />
          </Field>
        </div>
        <p className="text-[11.5px] leading-4 text-ink-3">
          {tr("上文越长越能接住伏笔和人物关系，但请求更慢、消耗更多；一般 1200 字够用。")}
        </p>
        <p className="text-[11.5px] leading-4 text-ink-3">
          {tr("本地模型第一次调用要几秒加载。状态条会显示「模型准备中」，加载完成显示「已就绪」。")}
        </p>
      </Card>

      <Card className="space-y-3 p-4">
        <Select
          label={tr("伴写风格")}
          hint={styleHint ? tr(styleHint) : undefined}
          value={settings.style}
          onChange={(event) => saveCompanion({ style: event.target.value as typeof settings.style })}
          options={styleOptions}
        />
        {settings.style === "custom" ? (
          <div className="space-y-3">
            <Textarea
              label={tr("自定义风格要求")}
              hint={tr("用一句话描述你要的写法，会原样作为约束交给模型。")}
              value={settings.customStyle}
              maxLength={300}
              placeholder={tr("例如：短句，少形容词，对白多，不写心理活动。")}
              onChange={(event) => saveCompanion({ customStyle: event.target.value })}
            />
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  label={tr("预设名称")}
                  placeholder={tr("例如：冷硬派对白")}
                  value={presetName}
                  maxLength={40}
                  onChange={(event) => setPresetName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      savePreset();
                    }
                  }}
                />
              </div>
              <Button
                variant="secondary"
                disabled={!presetName.trim() || !settings.customStyle.trim()}
                onClick={savePreset}
              >
                {tr("存为预设")}
              </Button>
            </div>
            {settings.presets.length > 0 ? (
              <div>
                <p className="text-[12.5px] font-medium text-ink-2">{tr("我的预设")}</p>
                <ul className="mt-1.5 space-y-1">
                  {settings.presets.map((preset) => (
                    <li
                      key={preset.id}
                      className="flex items-center gap-2 rounded-md border border-line bg-surface px-2 py-1.5"
                    >
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{preset.name}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => saveCompanion({ customStyle: preset.text })}
                      >
                        {tr("使用")}
                      </Button>
                      <IconButton label={tr("删除预设")} onClick={() => removePreset(preset.id)}>
                        <Trash2 className="size-3.5" />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <details className="rounded-md border border-line bg-surface-2/60 px-3 py-2">
              <summary className="cursor-pointer text-[12.5px] text-ink-2">{tr("看看范例提示词")}</summary>
              <div className="mt-2 space-y-2">
                {COMPANION_EXAMPLES.map((example) => {
                  const body = locale === "en" ? example.en : example.zh;
                  return (
                    <div key={example.title} className="rounded-md border border-line bg-surface p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-ink">{tr(example.title)}</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => saveCompanion({ customStyle: body })}
                        >
                          {tr("填入")}
                        </Button>
                      </div>
                      <p className="mt-1 text-[11.5px] leading-5 text-ink-3">{body}</p>
                    </div>
                  );
                })}
              </div>
            </details>
          </div>
        ) : null}
        <p className="text-[11.5px] leading-4 text-ink-3">
          {tr("风格只影响怎么写，不改故事内容。选「跟随文风档案」时，当前启用的文风守则会一起生效。")}
        </p>
      </Card>

      <Card className="p-4">
        <p className="text-[13px] font-medium text-ink">{tr("快捷键")}</p>
        <dl className="mt-2 grid gap-1.5 text-[12.5px] text-ink-2">
          {shortcuts.map(([key, description]) => (
            <div key={key} className="flex items-baseline gap-3">
              <dt className="w-14 shrink-0">
                <Kbd>{key}</Kbd>
              </dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <p className="text-[12px] leading-5 text-ink-3">
        {tr("这些设置只保存在本机。要带大纲、角色或素材写一整段，请到素材池用「起草一篇素材」。")}
      </p>
    </div>
  );
}
