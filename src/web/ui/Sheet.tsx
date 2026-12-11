// Bottom sheets and fields in the old app's style: a drag handle, an optional big title, filled
// inputs whose label floats up once there's a value, and uppercase action buttons.

import { useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { useBackClose } from '../back.ts';

export function Sheet(props: { title?: string; onClose: () => void; children: ReactNode; tall?: boolean; flush?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // The phone's back button closes the sheet on top, like Escape.
  useBackClose(props.onClose);
  useEffect(() => {
    // Only the sheet on top closes (one sheet can open another, e.g. in the AI review).
    const onKey = (e: KeyboardEvent) => {
      const sheets = document.querySelectorAll('.sheet-backdrop');
      if (e.key === 'Escape' && sheets[sheets.length - 1] === ref.current) props.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);
  return (
    <div className="sheet-backdrop" ref={ref} onClick={props.onClose}>
      <div className={`sheet${props.tall ? ' tall' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={props.title}>
        <button className="handle" onClick={props.onClose} aria-label="Close"><span /></button>
        <div className={`sheet-body${props.flush ? ' flush' : ''}`}>
          {props.title && <h2 className="sheet-title">{props.title}</h2>}
          {props.children}
        </div>
      </div>
    </div>
  );
}

/** A filled text field whose label sits inside it until there's a value. */
export function FloatField(props: InputHTMLAttributes<HTMLInputElement> & { label: string; suffix?: string; list?: string }) {
  const { label, suffix, className, ...input } = props;
  const id = useId();
  return (
    <div className={`ff${suffix ? ' has-suffix' : ''}${className ? ` ${className}` : ''}`}>
      <input id={id} placeholder=" " {...input} />
      <label htmlFor={id}>{label}</label>
      {suffix && <span className="ff-suffix">{suffix}</span>}
    </div>
  );
}

/** Free-text unit with the old app's suggestions. */
export const UNITS = ['g', 'oz', 'ml', 'serving', 'piece', 'tbsp', 'tsp', 'cup'];

export function UnitField(props: { label?: string; value: string; onChange: (v: string) => void }) {
  const listId = useId();
  return (
    <div className="ff unit">
      <input id={`${listId}-in`} placeholder=" " list={listId} value={props.value} onChange={(e) => props.onChange(e.target.value)} />
      <label htmlFor={`${listId}-in`}>{props.label ?? 'Unit'}</label>
      <span className="ff-caret">▾</span>
      <datalist id={listId}>{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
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
      <div className="actions">
        <button className="outline" onClick={props.onClose}>Cancel</button>
        <button className="danger-fill" onClick={() => { props.onClose(); props.onConfirm(); }}>{props.action}</button>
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
