import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { Modal, ModalTitle } from '../../Modal';
import { ZoneCanvas } from '../ZoneCanvas';

afterEach(() => cleanup());

function setup(rect: { x: number; y: number; w: number; h: number } | null = null) {
  const onChange = vi.fn();
  const { container } = render(
    <ZoneCanvas pngBase64="" widthPt={500} heightPt={500} rect={rect} onChange={onChange} />,
  );
  return { onChange, cnv: container.querySelector('canvas')! };
}

describe('ZoneCanvas', () => {
  it('commits a drag on mouseup', () => {
    const { onChange, cnv } = setup();
    fireEvent.mouseDown(cnv, { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(cnv, { clientX: 110, clientY: 60 });
    fireEvent.mouseUp(cnv);
    expect(onChange).toHaveBeenCalledWith({ x: 10, y: 10, w: 100, h: 50 });
  });

  it('Escape cancels an in-progress drag', () => {
    const { onChange, cnv } = setup();
    fireEvent.mouseDown(cnv, { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(cnv, { clientX: 110, clientY: 60 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.mouseUp(cnv);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Escape during a drag inside a dialog cancels the drag, not the dialog', () => {
    const onClose = vi.fn();
    const onChange = vi.fn();
    const { container } = render(
      <Modal onClose={onClose}>
        <ModalTitle>wizard</ModalTitle>
        <ZoneCanvas pngBase64="" widthPt={500} heightPt={700} rect={null} onChange={onChange} />
      </Modal>,
    );
    const cnv = container.querySelector('canvas')!;
    fireEvent.mouseDown(cnv, { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(cnv, { clientX: 110, clientY: 60 });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.mouseUp(cnv);
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('maps the pointer through the displayed size when CSS shrinks the canvas to fit', () => {
    const { onChange, cnv } = setup();
    // 500pt page shown at 250px on screen (fit to the scroll area's height).
    cnv.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 250, height: 250, right: 250, bottom: 250, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    fireEvent.mouseDown(cnv, { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(cnv, { clientX: 110, clientY: 60 });
    fireEvent.mouseUp(cnv);
    expect(onChange).toHaveBeenCalledWith({ x: 20, y: 20, w: 200, h: 100 });
  });

  it('caps its height with the --zone-canvas-max-h variable so the whole page fits', () => {
    const { cnv } = setup();
    expect(cnv.style.maxHeight).toBe('var(--zone-canvas-max-h, none)');
  });

  it('a tiny click does not commit (so the existing rect is kept)', () => {
    const { onChange, cnv } = setup({ x: 5, y: 5, w: 50, h: 50 });
    fireEvent.mouseDown(cnv, { clientX: 20, clientY: 20 });
    fireEvent.mouseUp(cnv);
    expect(onChange).not.toHaveBeenCalled();
  });
});
