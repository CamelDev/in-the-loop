import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  QuickAddChip,
  QuickAddChoice,
  QuickAddChoiceResolution,
  QuickAddChoicesInput,
  QuickAddParseResult,
} from "../api/types";
import { queryKeys } from "../api/queries";
import { formatErrorMessage } from "../utils/date";
import { RiskBadge } from "./RiskBadge";

function renderChip(chip: QuickAddChip, idx: number) {
  switch (chip.kind) {
    case "risk":
      return <RiskBadge key={`${chip.kind}-${idx}`} label={chip.label} />;
    case "blocked":
      return (
        <span key={`${chip.kind}-${idx}`} className="blocked-chip">
          {chip.label}
        </span>
      );
    case "priority": {
      const pClass =
        chip.value === "high"
          ? "p-high"
          : chip.value === "later"
            ? "p-later"
            : "p-normal";
      return (
        <span key={`${chip.kind}-${idx}`} className={`chip c-gray ${pClass}`}>
          {chip.label}
        </span>
      );
    }
    case "project":
      return (
        <span key={`${chip.kind}-${idx}`} className="chip c-blue">
          #{chip.label}
        </span>
      );
    case "initiative":
      return (
        <span key={`${chip.kind}-${idx}`} className="chip c-purple">
          #{chip.label}
        </span>
      );
    case "person":
      return (
        <span key={`${chip.kind}-${idx}`} className="chip c-gray">
          @{chip.label}
        </span>
      );
    case "waitingOn":
      return (
        <span key={`${chip.kind}-${idx}`} className="chip c-orange">
          {chip.label}
        </span>
      );
    case "due":
      return (
        <span key={`${chip.kind}-${idx}`} className="chip c-gray">
          Due: {chip.label}
        </span>
      );
  }
}

export interface QuickAddBarProps {
  disabled?: boolean;
}

/** Natural-language quick-add input with live parsed preview chips, disambiguation, and warnings. */
export function QuickAddBar({ disabled = false }: QuickAddBarProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const parseSeqRef = useRef(0);

  const [text, setText] = useState("");
  const [choices, setChoices] = useState<QuickAddChoicesInput>({});
  const [parsed, setParsed] = useState<QuickAddParseResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const runParse = (nextText: string, nextChoices: QuickAddChoicesInput) => {
    const seq = ++parseSeqRef.current;
    if (nextText.trim().length === 0) {
      setParsed(null);
      return;
    }
    const choicesArg = Object.keys(nextChoices).length > 0 ? nextChoices : undefined;
    void window.intheloop.quickAdd
      .parse(nextText, choicesArg)
      .then((res) => {
        if (parseSeqRef.current === seq) {
          setParsed(res);
        }
      })
      .catch(() => {
        if (parseSeqRef.current === seq) {
          setParsed(null);
        }
      });
  };

  const handleTextChange = (nextText: string) => {
    setText(nextText);
    setSubmitError(null);
    if (nextText.trim().length === 0) {
      setChoices({});
      setParsed(null);
      return;
    }
    runParse(nextText, choices);
  };

  const handleChoice = (key: string, resolution: QuickAddChoiceResolution) => {
    const nextChoices: QuickAddChoicesInput = {
      ...choices,
      [key]: resolution,
    };
    setChoices(nextChoices);
    setSubmitError(null);
    runParse(text, nextChoices);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (disabled || submitting || text.trim().length === 0) return;

    const requiredChoice = parsed?.choicesNeeded.find((c) => c.required);
    if (requiredChoice) {
      setSubmitError(requiredChoice.message);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const choicesArg = Object.keys(choices).length > 0 ? choices : undefined;
      await window.intheloop.quickAdd.commit(text, choicesArg);
      parseSeqRef.current++;
      setText("");
      setChoices({});
      setParsed(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.people });
      void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
    } catch (err) {
      setSubmitError(formatErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const extraWarnings =
    parsed?.warnings.filter(
      (w) =>
        w.code !== "empty_title" &&
        !(
          w.code === "unknown_person" &&
          parsed.choicesNeeded.some((c) => c.reason === "unknown_person" && c.token === w.token)
        ),
    ) ?? [];

  const renderChoice = (choice: QuickAddChoice) => {
    if (choice.reason === "unknown_person") {
      const suggestedName = choice.suggestedName ?? choice.token.replace(/^@/, "");
      return (
        <div key={choice.key} className="warn qa-warn">
          <span>{choice.message}</span>
          {choice.canCreatePerson && (
            <button
              type="button"
              className="btn sm"
              onClick={() =>
                handleChoice(choice.key, {
                  action: "create_person",
                  name: suggestedName,
                })
              }
            >
              Create
            </button>
          )}
          <button
            type="button"
            className="btn sm"
            onClick={() => handleChoice(choice.key, { action: "keep" })}
          >
            Keep in title
          </button>
        </div>
      );
    }

    return (
      <div key={choice.key} className="qa-choice">
        <span>{choice.message}</span>
        {choice.options.map((opt) => (
          <button
            key={`${opt.kind}-${opt.slug}`}
            type="button"
            className="btn sm"
            onClick={() => handleChoice(choice.key, { action: opt.kind, slug: opt.slug })}
          >
            {opt.name}
            {opt.detail ? ` (${opt.detail})` : ""}
          </button>
        ))}
        <button
          type="button"
          className="btn sm"
          onClick={() => handleChoice(choice.key, { action: "keep" })}
        >
          Keep in title
        </button>
      </div>
    );
  };

  return (
    <form className="qa-wrap" onSubmit={(e) => void handleSubmit(e)}>
      <div className="qa">
        <label htmlFor="quick-add-input" className="sr-only">
          Quick add a task
        </label>
        <input
          ref={inputRef}
          id="quick-add-input"
          type="text"
          value={text}
          disabled={disabled}
          onChange={(e) => handleTextChange(e.target.value)}
          placeholder="Add a task. Try “Fix rounding bug tomorrow #risk !high @sam”"
        />
        <button
          type="submit"
          className="btn pri-b qa-submit"
          disabled={disabled || submitting || text.trim().length === 0}
        >
          Add
        </button>
      </div>

      {parsed && parsed.tokens.length > 0 && (
        <div className="qa-chips" aria-label="Parsed task fields">
          {parsed.tokens.map((chip, idx) => renderChip(chip, idx))}
        </div>
      )}

      {parsed?.choicesNeeded.map(renderChoice)}

      {extraWarnings.map((w, idx) => (
        <div key={`${w.code}-${idx}`} className="warn qa-warn">
          <span>{w.message}</span>
        </div>
      ))}

      {submitError && (
        <div className="err" role="alert">
          {submitError}
        </div>
      )}
    </form>
  );
}
