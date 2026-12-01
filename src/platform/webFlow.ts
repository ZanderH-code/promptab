import type { AsyncArea } from './appStorage'

/**
 * A web sign-in leaves the page, so the intent that started it (enable sync, delete the cloud copy) has to
 * travel through the OAuth flow itself. Storing it inside the flow record keys it to that flow's `state`;
 * shared local storage no longer carries a flag that another tab or a later sign-in could pick up.
 */
export const WEB_FLOW_KEY = 'mnt.gdrive.web.flow'
export type SignInIntent = 'delete' | 'enable'
export type WebFlow = { state: string; nonce: string; intent?: SignInIntent }

type WebLocation = { hash: string }

/** The intent of the exact redirect in this tab's address bar, while its flow is still waiting to be consumed. */
export async function pendingWebIntent(session: AsyncArea | undefined, location: WebLocation | undefined): Promise<SignInIntent | undefined> {
  if (!session || !location) return undefined
  const flow = (await session.get(WEB_FLOW_KEY))[WEB_FLOW_KEY] as Partial<WebFlow> | undefined
  if (!flow || typeof flow.state !== 'string' || (flow.intent !== 'delete' && flow.intent !== 'enable')) return undefined
  const fragment = location.hash.startsWith('#') ? location.hash.slice(1) : ''
  return new URLSearchParams(fragment).get('state') === flow.state ? flow.intent : undefined
}
