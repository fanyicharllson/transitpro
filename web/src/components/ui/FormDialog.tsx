import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { Button } from './Button';

// A native <dialog> opened with showModal(): focus stays inside, Escape closes it, screen readers announce it
export function FormDialog({ title, submitLabel, pending, onSubmit, onClose, children }: Readonly<{
  title: string;
  submitLabel: string;
  pending: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal(); // React runs this twice in development: open it once
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby="form-dialog-title"
      onClose={onClose}
      className="tp-pop dark-pop m-auto w-full max-w-[520px] rounded-[22px] bg-surface p-0 text-ink shadow-[0_24px_60px_rgba(14,23,38,0.25)] backdrop:bg-ink/40"
    >
      <form onSubmit={submit} className="flex flex-col gap-4 p-6">
        <h2 id="form-dialog-title" className="text-[22px] font-extrabold tracking-[-0.4px] text-ink">
          {title}
        </h2>
        {children}
        <div className="flex justify-end gap-2.5">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
