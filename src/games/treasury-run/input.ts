import { neutralInput } from './engine.ts';
import type { DrivingInput } from './engine.ts';

export type InputActions = {
  primary: () => void; pause: () => void; back: () => void;
  camera: () => void; recover: () => void; mute: () => void; delivery: () => void;
  disconnected: () => void; suspended: () => void;
};
export type PadState = Pick<Gamepad, 'axes' | 'buttons'>;
export const deadZone = (value: number): number => Math.abs(value) < 0.1 ? 0 : Math.sign(value) * Math.min(1, (Math.abs(value) - 0.1) / 0.85);
/** Finer control near centre while still reaching full lock at the edge of the stick. */
export const steeringCurve = (value: number): number => Math.sign(value) * Math.abs(deadZone(value)) ** 1.4;
export function readGamepad(pad: PadState): DrivingInput {
  const value = (index: number) => pad.buttons[index]?.value ?? 0;
  const pressed = (index: number) => pad.buttons[index]?.pressed ?? false;
  const direction = Number(pressed(15)) - Number(pressed(14));
  return {
    steer: direction || steeringCurve(pad.axes[0] ?? 0), throttle: value(7), brake: value(6),
    boost: pressed(0) || pressed(5), handbrake: pressed(1),
    cameraX: deadZone(pad.axes[2] ?? 0), cameraY: deadZone(pad.axes[3] ?? 0), lookBack: pressed(4),
  };
}

export class GameInput {
  readonly keys = new Set<string>();
  readonly touch = neutralInput();
  controllerName = '';
  private activeIndex: number | null = null;
  private previousButtons: boolean[] = [];
  private focused = true;
  private actions: InputActions;

  constructor(actions: InputActions) {
    this.actions = actions;
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    window.addEventListener('blur', this.blur);
    window.addEventListener('focus', this.focus);
    document.addEventListener('visibilitychange', this.visibility);
  }

  private keyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    // Keep native buttons and links keyboard-operable without firing the game action twice.
    if (target?.closest('button, a') && ['Enter', 'Space'].includes(event.code)) return;
    const handled = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'Space', 'ShiftLeft', 'ShiftRight', 'Enter', 'Escape', 'KeyP', 'KeyC', 'KeyR', 'KeyM', 'KeyF', 'KeyB', 'KeyQ'];
    if (!handled.includes(event.code) || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    this.keys.add(event.code);
    if (event.repeat) return;
    switch (event.code) {
      case 'Enter': this.actions.primary(); break;
      case 'Escape': case 'KeyP': this.actions.pause(); break;
      case 'KeyC': this.actions.camera(); break;
      case 'KeyR': this.actions.recover(); break;
      case 'KeyM': this.actions.mute(); break;
      case 'KeyF': this.actions.delivery(); break;
      case 'KeyB': this.actions.back(); break;
    }
  };
  private keyUp = (event: KeyboardEvent) => { this.keys.delete(event.code); };
  private blur = () => { this.focused = false; this.clear(); this.actions.suspended(); };
  private focus = () => { this.focused = true; };
  private visibility = () => { if (document.hidden) this.blur(); else this.focus(); };

  clear() { this.keys.clear(); Object.assign(this.touch, neutralInput()); }

  poll(): DrivingInput {
    if (!this.focused || document.hidden) return neutralInput();
    const input = { ...this.touch };
    input.steer += Number(this.keys.has('KeyD') || this.keys.has('ArrowRight')) - Number(this.keys.has('KeyA') || this.keys.has('ArrowLeft'));
    input.throttle = Math.max(input.throttle, Number(this.keys.has('KeyW') || this.keys.has('ArrowUp')));
    input.brake = Math.max(input.brake, Number(this.keys.has('KeyS') || this.keys.has('ArrowDown')));
    input.handbrake ||= this.keys.has('Space');
    input.boost ||= this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    input.lookBack ||= this.keys.has('KeyQ');
    let pads: (Gamepad | null)[] = [];
    try { pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : []; } catch { /* Keyboard and touch remain available. */ }
    const active = this.activeIndex === null ? undefined : pads[this.activeIndex];
    if (this.activeIndex !== null && !active?.connected) {
      this.activeIndex = null; this.controllerName = ''; this.previousButtons = [];
      this.clear();
      this.actions.disconnected();
      return neutralInput();
    }
    const pad = active?.connected ? active : pads.find(p => p?.connected && p.mapping === 'standard');
    if (!pad) return input;
    if (this.activeIndex !== pad.index) { this.activeIndex = pad.index; this.previousButtons = []; }
    this.controllerName = /xbox|xinput/i.test(pad.id) ? 'XBOX CONNECTED' : 'CONTROLLER CONNECTED';
    const controller = readGamepad(pad);
    if (Math.abs(controller.steer) > Math.abs(input.steer)) input.steer = controller.steer;
    input.throttle = Math.max(input.throttle, controller.throttle); input.brake = Math.max(input.brake, controller.brake);
    input.boost ||= controller.boost; input.handbrake ||= controller.handbrake;
    input.cameraX = controller.cameraX; input.cameraY = controller.cameraY; input.lookBack ||= controller.lookBack;
    const actions: [number, () => void][] = [[0, this.actions.primary], [1, this.actions.back], [2, this.actions.camera],
      [3, this.actions.recover], [9, this.actions.pause], [12, this.actions.delivery]];
    for (const [button, action] of actions) if (pad.buttons[button]?.pressed && !this.previousButtons[button]) action();
    this.previousButtons = pad.buttons.map(button => button.pressed);
    return input;
  }

  dispose() {
    window.removeEventListener('keydown', this.keyDown); window.removeEventListener('keyup', this.keyUp);
    window.removeEventListener('blur', this.blur); window.removeEventListener('focus', this.focus);
    document.removeEventListener('visibilitychange', this.visibility); this.clear();
  }
}
