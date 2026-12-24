/**
 * The origin artefact.
 *
 * This is Mahit's actual HelloWorld.java from MahitP/hello-world, first
 * committed 2026-04-13, reproduced byte for byte including its irregular tab
 * indentation. The irregularity is not a defect to be tidied — it is evidence
 * of a first program, and this is a museum.
 *
 * Worth noticing, because it is the whole reason this exhibit opens the museum:
 * the program does not print from main. It constructs an instance and prints
 * from the constructor. On day one, the author was already reaching for objects.
 */
export const HELLO_WORLD_SOURCE = `public class HelloWorld
{
\tpublic HelloWorld()
\t{
\t\tSystem.out.println("Hello World");
\t}

\tpublic static void main (String[] args)
\t {
\t \tHelloWorld app = new HelloWorld();
 \t \t}

}`;

export const HELLO_WORLD_META = {
  repository: 'MahitP/hello-world',
  firstCommit: '2026-04-13',
  language: 'Java',
  lineCount: HELLO_WORLD_SOURCE.split('\n').length,
};

const PRINT_PATTERN = /System\.out\.println\("([^"]*)"\)/;

/**
 * Pure stepping model over a source file: one step reveals one line, emitting
 * an event when a line does something observable.
 *
 * No three.js, no DOM, no timers. The presenter decides pacing.
 */
export class SourceDocument {
  constructor(source) {
    this._lines = source === '' ? [] : source.split('\n');
    this.reset();
  }

  get lines() { return [...this._lines]; }

  get lineCount() { return this._lines.length; }

  get done() { return this._revealed >= this._lines.length; }

  get state() {
    return { revealed: this._revealed, total: this._lines.length, printed: [...this._printed] };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  reset() {
    this._revealed = 0;
    this._printed = [];
    this._events = [];
    return this.state;
  }

  step() {
    if (this.done) return { done: true, events: [] };

    const index = this._revealed;
    const text = this._lines[index];
    this._revealed += 1;

    const events = [{ type: 'lineRevealed', index, text }];

    const match = PRINT_PATTERN.exec(text);
    if (match) {
      this._printed.push(match[1]);
      events.push({ type: 'printed', text: match[1] });
    }

    this._events = [];
    return { done: this.done, events };
  }
}
