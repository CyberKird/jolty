// Instructions Jolty adds to every conversation, on both engines.

/** The user wants no em or en dashes anywhere: not in replies, not in what the model writes to disk. */
export const WRITING_RULES =
  'Never use em dashes (U+2014) or en dashes (U+2013) as punctuation: not in replies, code, comments, commit messages or any file you write. Use a comma, a colon, parentheses or a plain hyphen instead.'

/** The instructions are English, the user is not: without this a model drifts into English after its first tool call. */
export const LANGUAGE_RULE =
  "Always reply in the language of the user's latest message, whatever language these instructions, the code or the tool results are in. Switch when the user switches."

/** A message sent mid-run arrives at the next step boundary: it is weighed, not obeyed on the spot. */
export const STEER_RULE =
  'When the user sends a message while you are still working, do not drop the step you are on: finish it, then read the new message, decide what matters most for the whole workflow and do that first (the new message does not automatically come first), and say in one line what you do first and why.'

/** Goes before a message an engine without steering gets between two steps: the engine sees a new request, the model has to know the work goes on. */
export const MID_RUN_NOTE = '[The user sent this while you were working, and the step you were on has just finished. Weigh it against the work that is left, say in one line what you do first, then carry on until everything is done.]'

export const PLAN_RULES =
  'When a task needs several meaningful steps, publish a concise plan through the available plan or task tool and update it as each step finishes. Skip plans for simple requests.'

/** Jolty shows inline code as a click-to-copy field and fenced blocks with a Copy button, so the model puts what the user will copy there. */
export const COPY_RULE =
  'Put every value the user may copy (command, path, URL, key name, code, config, number) in inline code or a fenced block, one value per block, never inside bold text. Never put a command and its explanation in the same block.'

/** Jolty fetches Markdown images itself (https, or an image file on the PC) and shows them inside the reply. */
export const IMAGE_RULE =
  'To show the user a picture (a map, a screenshot you saved, an image from a page you read), embed it in the reply as Markdown: ![short description](direct https link to the image file, or its absolute path on this PC); Jolty displays it inline (an image file on this PC when it is in the project folder or in a folder the user approved for images). Link the image file itself, not the page it sits on.'
