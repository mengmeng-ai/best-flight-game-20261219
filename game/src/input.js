// Keyboard and mouse input. Held keys are polled by the flight model each frame;
// one-shot keys (pause, gear, flaps, cargo…) are queued as actions the main loop
// drains, so a tap between frames is never lost. Dragging with the mouse held
// steers like a stick: pull down to climb, push up to dive, sideways to bank.

const ACTION_KEYS = {
  Enter: 'start', Space: 'start',
  KeyP: 'pause', Escape: 'pause',
  KeyR: 'restart',
  KeyC: 'camera',
  KeyG: 'gear',
  KeyF: 'flaps',
  KeyB: 'cargo',
  KeyM: 'mute',
  KeyH: 'help',
};

export class Input {
  constructor(canvas) {
    this.held = new Set();
    this.actions = [];
    this.mouseSteer = { x: 0, y: 0, active: false };
    this.anyGesture = false;
    this.dragStart = null;

    window.addEventListener('keydown', (event) => {
      if (event.repeat) return;
      this.anyGesture = true;
      this.held.add(event.code);
      // Ctrl is the throttle-down key, so Ctrl+R must not also restart the run.
      const action = (event.ctrlKey || event.metaKey) ? null : ACTION_KEYS[event.code];
      if (action) this.actions.push(action);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) {
        event.preventDefault();
      }
    });
    window.addEventListener('keyup', (event) => this.held.delete(event.code));
    window.addEventListener('blur', () => {
      this.held.clear();
      this.mouseSteer.active = false;
    });

    canvas.addEventListener('pointerdown', (event) => {
      this.anyGesture = true;
      this.dragStart = { x: event.clientX, y: event.clientY };
      this.mouseSteer.active = true;
      this.actions.push('click');
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!this.dragStart) return;
      const clamp = (v) => Math.max(-1, Math.min(1, v));
      this.mouseSteer.x = clamp((event.clientX - this.dragStart.x) / 160);
      this.mouseSteer.y = clamp((event.clientY - this.dragStart.y) / 160);
    });
    const endDrag = () => {
      this.dragStart = null;
      this.mouseSteer.active = false;
      this.mouseSteer.x = 0;
      this.mouseSteer.y = 0;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }

  down(...codes) {
    return codes.some((code) => this.held.has(code));
  }

  /** Take the queued one-shot actions, clearing the queue. */
  drainActions() {
    const taken = this.actions;
    this.actions = [];
    return taken;
  }

  /**
   * The pilot's four control axes, each -1..1:
   * throttle (W/S, Shift/Ctrl), pitch (arrows, stick), roll (arrows, stick),
   * rudder (A/D). Pitch is positive nose-up.
   */
  axes() {
    let throttle = 0;
    if (this.down('KeyW', 'ShiftLeft', 'ShiftRight')) throttle += 1;
    if (this.down('KeyS', 'ControlLeft', 'ControlRight')) throttle -= 1;
    let pitch = 0;
    if (this.down('ArrowDown')) pitch += 1; // pull back to climb, like a real stick
    if (this.down('ArrowUp')) pitch -= 1;
    let roll = 0;
    if (this.down('ArrowRight')) roll += 1;
    if (this.down('ArrowLeft')) roll -= 1;
    let rudder = 0;
    if (this.down('KeyD')) rudder += 1;
    if (this.down('KeyA')) rudder -= 1;
    if (this.mouseSteer.active) {
      roll += this.mouseSteer.x;
      pitch += this.mouseSteer.y;
    }
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    return {
      throttle: clamp(throttle),
      pitch: clamp(pitch),
      roll: clamp(roll),
      rudder: clamp(rudder),
      brake: this.down('Space') && !this.down('Enter'),
    };
  }
}
