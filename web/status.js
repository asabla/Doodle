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

    if (version.length > 128 || /[\r\n]/.test(version)) {
      return "The server returned an invalid version.";
    }

    return `Connected to Doodle · ${version}`;
  } catch {
    return "Connection lost. Check that doodle serve is running.";
  }
}
