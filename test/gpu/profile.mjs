import fs from 'node:fs';

/** Closes a Chrome and removes its profile. Its processes let go of their files a little after it ends, so it tries for some seconds. */
export async function removeProfile(chrome, profile) {
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    const gone = new Promise((ok) => chrome.once('exit', ok));
    chrome.kill();
    await gone;
  }
  try {
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  } catch (error) {
    console.log(`Its profile is still in ${profile}: ${error.message}`);
  }
}
