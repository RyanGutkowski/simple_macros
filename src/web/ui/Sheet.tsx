// A bottom sheet (full screen on phones) and a few small shared pieces.

import { useEffect, type ReactNode } from 'react';

export function Sheet(props: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);
  return (
    <div className="sheet-backdrop" onClick={props.onClose}>
      <div className={`sheet${props.wide ? ' wide' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={props.title}>
        <div className="sheet-head">
          <h2>{props.title}</h2>
          <button className="icon" onClick={props.onClose} aria-label="Close">✕</button>
        </div>
        <div className="sheet-body">{props.children}</div>
      </div>
    </div>
  );
}

export function Field(props: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      {props.children}
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

/** A list of choices in a sheet, like the old app's long-press menus. Items close it themselves. */
export function Menu(props: {
  title: string;
  items: { label: string; onClick: () => void; danger?: boolean; hidden?: boolean }[];
  onClose: () => void;
}) {
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <div className="menu">
        {props.items.filter((i) => !i.hidden).map((i) => (
          <button key={i.label} className={i.danger ? 'danger' : ''} onClick={i.onClick}>
            {i.label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

export function Confirm(props: { title: string; message: string; action: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <p className="muted">{props.message}</p>
      <div className="row end">
        <button className="ghost" onClick={props.onClose}>Cancel</button>
        <button className="danger" onClick={() => { props.onClose(); props.onConfirm(); }}>{props.action}</button>
      </div>
    </Sheet>
  );
}

export function MacroLine(props: { calories: number; protein: number; carbs: number; fat: number }) {
  return (
    <span className="macro-line">
      <b>{Math.round(props.calories)}</b> kcal · P {Math.round(props.protein)} · C {Math.round(props.carbs)} · F {Math.round(props.fat)}
    </span>
  );
}
