/** @param {typeof fetch} request */
export async function serverStatus(request) {
  try {
    const response = await request("/api/version", {
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      return "The server returned an error. Check the terminal.";
    }

    const version = (await response.text()).trim();
    if (!version) {
      return "The server returned an empty version.";
    }

    return `Connected to Doodle · ${version}`;
  } catch {
    return "Connection lost. Check that doodle serve is running.";
  }
}
