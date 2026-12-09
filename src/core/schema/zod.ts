import * as z from 'zod/mini'
import { en } from 'zod/locales'

// zod/mini ships no messages; issue text is shown to people and fed back to the AI, so keep English.
z.config(en())

export { z }
