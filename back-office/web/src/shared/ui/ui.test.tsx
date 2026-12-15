// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// Shared controls: the confirmation dialog, with its keyboard and focus handling, and the
// segmented control.
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import ConfirmDialog from './ConfirmDialog.tsx';
import SegmentedControl from './SegmentedControl.tsx';

function Dialog({
  busy = false,
  onConfirm = () => {},
}: {
  busy?: boolean;
  onConfirm?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <ConfirmDialog
        open={open}
        title="Delete it?"
        confirmLabel="Delete"
        cancelLabel="Keep"
        danger
        busy={busy}
        onCancel={() => setOpen(false)}
        onConfirm={onConfirm}
      >
        <p>It cannot be undone.</p>
      </ConfirmDialog>
    </>
  );
}

const frame = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });

describe('the confirmation dialog', () => {
  it('opens on the safe choice, keeps the focus within, and gives it back when closed', async () => {
    render(<Dialog />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('alertdialog', { name: 'Delete it?' });
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.body.style.overflow).toBe('hidden');
    await frame();
    const keep = screen.getByRole('button', { name: 'Keep' });
    const remove = screen.getByRole('button', { name: 'Delete' });
    expect(document.activeElement).toBe(keep);
    expect(remove.className).toContain('danger');

    // Tab from the last goes to the first; Shift+Tab from the first to the last.
    remove.focus();
    fireEvent.keyDown(remove, { key: 'Tab' });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(remove);
    // Within, the browser moves the focus itself.
    keep.focus();
    fireEvent.keyDown(keep, { key: 'Tab' });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: 'Enter' });

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(opener);
  });

  it('closes on a click beside it, but not on one within it', () => {
    render(<Dialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.mouseDown(screen.getByText('It cannot be undone.'));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('alertdialog').parentElement!);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('confirms with its button', () => {
    const onConfirm = vi.fn();
    render(<Dialog onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('cannot be closed while it works', () => {
    render(<Dialog busy />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('alertdialog');
    expect(screen.getByRole('button', { name: 'Delete' }).getAttribute('aria-busy')).toBe('true');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.mouseDown(dialog.parentElement!);
    // With every button disabled, Tab has nowhere to go.
    const tab = fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(tab).toBe(false);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
});

describe('the segmented control', () => {
  it('marks the chosen option and reports another', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="View"
        value="list"
        onChange={onChange}
        options={[
          { value: 'list', label: 'List' },
          { value: 'grid', label: 'Grid' },
        ]}
      />,
    );
    expect(screen.getByRole('group', { name: 'View' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Grid' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(onChange).toHaveBeenCalledWith('grid');
  });
});
