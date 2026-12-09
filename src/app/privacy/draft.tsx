import type { ReactNode } from "react";
import { COMPANY, POLICY_VERSION, companyFacts } from "./policy";

/** A fact the owner still has to give. Shown as a gap, never guessed. */
export function Fact({ name, label }: { name: keyof typeof COMPANY; label: string }) {
  const value = companyFacts()[name];
  return value ? (
    <>{value}</>
  ) : (
    <mark className="rounded bg-brand-soft px-1 font-semibold text-ink">
      [to be added: {label}]
    </mark>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold tracking-[-0.02em]">{title}</h2>
      {children}
    </section>
  );
}

export function Points({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-2 pl-5">{children}</ul>;
}

/** The frame of a legal page that a lawyer has not approved yet. */
export function DraftPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="page-wrap flex max-w-[760px] flex-col gap-8 py-10 leading-relaxed sm:py-14">
      <header className="flex flex-col gap-4">
        <h1 className="text-3xl leading-tight font-bold tracking-[-0.04em]">{title}</h1>
        <p
          role="note"
          className="rounded-2xl border-2 border-line-strong bg-surface p-5 font-medium"
        >
          Draft. A lawyer has not approved this page yet, and it may change. Version{" "}
          {POLICY_VERSION}.
        </p>
      </header>
      {children}
    </div>
  );
}
