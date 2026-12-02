import { useEffect, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { AppSettings, ModeRunBudget } from "@pi-desktop/shared";
import { Input, SettingsToggle } from "../../components/ui";
import { SettingsRow } from "../settings/primitives";
import { modeBudgetFieldText, parseModeBudgetField } from "./mode-run-model";
import "../../styles/modes.css";

/** Initial values for a new explicit override, not the effective definition budget. */
const GOAL_OVERRIDE_INITIAL_BUDGET: ModeRunBudget = { maxTurns: 20, maxTokens: null };

export function goalBudgetSetting(settings: Pick<AppSettings, "goalBudget">): ModeRunBudget {
  return settings.goalBudget ?? GOAL_OVERRIDE_INITIAL_BUDGET;
}

/**
 * Settings → Agent behavior: an explicit override for new Goal runs only.
 * When off, the Host reads the Goal definition's budget. When on, an empty
 * field means unlimited; changes save on blur or Enter.
 */
export function GoalBudgetSettingsRow({
  settings,
  saveSettings,
}: {
  settings: AppSettings;
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const hasOverride = settings.goalBudget != null;
  const saved = goalBudgetSetting(settings);
  const [text, setText] = useState(() => ({
    maxTurns: modeBudgetFieldText(saved.maxTurns),
    maxTokens: modeBudgetFieldText(saved.maxTokens),
  }));
  useEffect(() => {
    setText({ maxTurns: modeBudgetFieldText(saved.maxTurns), maxTokens: modeBudgetFieldText(saved.maxTokens) });
  }, [saved.maxTurns, saved.maxTokens]);

  const commit = (field: keyof ModeRunBudget) => {
    const value = parseModeBudgetField(text[field], field);
    if (value === undefined) {
      setText((current) => ({ ...current, [field]: modeBudgetFieldText(saved[field]) }));
      return;
    }
    if (!hasOverride || value === saved[field]) return;
    void saveSettings({ goalBudget: { ...saved, [field]: value } });
  };
  const onKeyDown = (field: keyof ModeRunBudget) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit(field);
    }
  };

  return (
    <SettingsRow
      title={t("settings.goalBudget")}
      description={hasOverride
        ? t("settings.goalBudgetDesc")
        : t("settings.goalBudgetUseDefinition")}
    >
      <div className="settings-goal-budget">
        <SettingsToggle
          checked={hasOverride}
          label={t("settings.goalBudgetOverride")}
          onChange={() => void saveSettings({ goalBudget: hasOverride ? null : GOAL_OVERRIDE_INITIAL_BUDGET })}
        />
        {hasOverride && (["maxTurns", "maxTokens"] as const).map((field) => {
          const label = t(field === "maxTurns" ? "settings.goalBudgetTurns" : "settings.goalBudgetTokens");
          return (
            <label key={field} className="settings-goal-budget-field">
              <span>{label}</span>
              <Input
                className="settings-goal-budget-input"
                inputMode="numeric"
                placeholder={t("modes.run.unlimited")}
                value={text[field]}
                onChange={(event) => setText((current) => ({ ...current, [field]: event.target.value }))}
                onBlur={() => commit(field)}
                onKeyDown={onKeyDown(field)}
              />
            </label>
          );
        })}
      </div>
    </SettingsRow>
  );
}
