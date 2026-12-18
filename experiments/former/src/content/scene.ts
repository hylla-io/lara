import type { IdOp } from '../ops.ts';
import { cloneView, type SceneView } from '../tree.ts';
import type { EditSpec } from './edit-spec.ts';

/** T3: a unit-circle scene call with three timed sentences and draggable points. */
export const sceneReference: SceneView = {
  view: 'scene',
  id: 'circle',
  preset: 'unit-circle',
  params: { angle: 30, unit: 'deg', show_triangle: true },
  narration: [
    { id: 's1', time: 0, text: 'This is the unit circle, with radius one.' },
    { id: 's2', time: 4, text: 'Drag the point P around the circle.' },
    { id: 's3', time: 9, text: 'Its x coordinate is the cosine and its y coordinate is the sine.' },
  ],
  points: [
    { id: 'p', x: 0.866, y: 0.5, drag: 'circle' },
    { id: 'l', x: -0.6, y: 0.9, drag: 'free' },
  ],
};

/** The scripted reorder every scene edit starts from: sentences must stay in time order, so points move. */
export function reorderScene(s: SceneView): SceneView {
  const c = cloneView(s);
  c.points.reverse();
  return c;
}

const say = (s: SceneView, id: string) => s.narration.find((n) => n.id === id)!;
const point = (s: SceneView, id: string) => s.points.find((p) => p.id === id)!;
const ops = (...xs: IdOp[]): IdOp[] => xs;

export const sceneEdits: EditSpec<SceneView>[] = [
  {
    say: 'Set param angle to the number 45.',
    change: (s) => void (s.params.angle = 45),
    b: ops({ op: 'set', at: 'param:angle', value: 45 }),
    c: '~ param:angle value=45',
  },
  {
    say: 'Set param unit to the text rad.',
    change: (s) => void (s.params.unit = 'rad'),
    b: ops({ op: 'set', at: 'param:unit', value: 'rad' }),
    c: '~ param:unit value="rad"',
  },
  {
    say: 'Change the text of sentence s2 to: Drag P slowly around the circle.',
    change: (s) => void (say(s, 's2').text = 'Drag P slowly around the circle.'),
    b: ops({ op: 'set', at: 'say:s2', text: 'Drag P slowly around the circle.' }),
    c: '~ cell:s2.text Drag P slowly around the circle.',
  },
  {
    say: 'Move sentence s3 to 8 seconds.',
    change: (s) => void (say(s, 's3').time = 8),
    b: ops({ op: 'set', at: 'say:s3', time: 8 }),
    c: '~ say:s3 time=8',
  },
  {
    say: 'Add sentence s4 at 12 seconds, with the text: Watch the triangle change shape.',
    change: (s) => void s.narration.push({ id: 's4', time: 12, text: 'Watch the triangle change shape.' }),
    b: ops({ op: 'add', at: 'say:s4', time: 12, text: 'Watch the triangle change shape.' }),
    c: '+ say:s4 @12 Watch the triangle change shape.',
  },
  {
    say: 'Remove sentence s1.',
    change: (s) => void s.narration.shift(),
    b: ops({ op: 'remove', at: 'say:s1' }),
    c: '- say:s1',
  },
  {
    say: 'Move point p to x 0.707, y 0.707.',
    change: (s) => void Object.assign(point(s, 'p'), { x: 0.707, y: 0.707 }),
    b: ops({ op: 'set', at: 'point:p', x: 0.707, y: 0.707 }),
    c: '~ point:p x=0.707 y=0.707',
  },
  {
    say: 'Make point l fixed, so it cannot be dragged.',
    change: (s) => void (point(s, 'l').drag = 'fixed'),
    b: ops({ op: 'set', at: 'point:l', drag: 'fixed' }),
    c: '~ point:l drag=fixed',
  },
  {
    say: 'Add a point q at the end, at x 0, y 1, dragged along the circle.',
    change: (s) => void s.points.push({ id: 'q', x: 0, y: 1, drag: 'circle' }),
    b: ops({ op: 'add', at: 'point:q', x: 0, y: 1, drag: 'circle' }),
    c: '+ point:q 0,1 drag=circle',
  },
  {
    say: 'Set param show_triangle to false.',
    change: (s) => void (s.params.show_triangle = false),
    b: ops({ op: 'set', at: 'param:show_triangle', value: false }),
    c: '~ param:show_triangle value=false',
  },
];
