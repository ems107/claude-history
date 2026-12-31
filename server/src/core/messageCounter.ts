import { isRec, str, type RawLine } from './jsonl.ts';
import { extractPrompt, injectedOrigin, queuedPrompt } from './summarizer.ts';

type Prompt = NonNullable<ReturnType<typeof extractPrompt>>;

/**
 * What a line says somebody typed, or null.
 *
 * A `user` line Claude Code injected (a background command reporting back) is
 * not a prompt: it is tool output wearing the user role. And a prompt typed while
 * Claude was working comes in an envelope of its own and nowhere else (see
 * `queuedPrompt`).
 */
function typedPrompt(o: RawLine): Prompt | null {
  if (o.type === 'attachment') {
    const typed = queuedPrompt(o);
    return typed ? extractPrompt(typed) : null;
  }
  if (o.type !== 'user' || o.isMeta === true || !isRec(o.message) || injectedOrigin(o) !== null) return null;
  return typeof o.message.content === 'string' ? extractPrompt(o.message.content) : null;
}

/**
 * The prompts and the answers of a transcript, for the two full reads there are:
 * the enricher's, which the list shows, and the viewer's. The unread count of a
 * row is one taken from the other, so both have to come out of the same rule.
 * Fed with the lines `replayFilter` lets through.
 */
export function messageCounter() {
  const answers = new Set<string>();
  let prompts = 0;
  return {
    /** Counts a line, and hands back the prompt when it is one. */
    read(o: RawLine): Prompt | null {
      if (o.type === 'assistant' && isRec(o.message)) {
        const id = str(o.message.id);
        if (id) answers.add(id);
        return null;
      }
      const prompt = typedPrompt(o);
      if (prompt) prompts++;
      return prompt;
    },
    prompts: () => prompts,
    answers: () => answers.size,
  };
}
