// Mirror the dynamic server's deliberately narrow native-loopback exception.
// Browsers normalize host aliases and dot segments, so compare the raw URL.
export function isNativeLoopbackCallback(value: string): boolean {
  if (
    value.length > 1024 ||
    !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}\/[A-Za-z0-9._~/-]*$/.test(
      value,
    )
  )
    return false;
  try {
    const url = new URL(value);
    return (
      url.href === value &&
      !!url.port &&
      url.port !== "80" &&
      !url.pathname.includes("//")
    );
  } catch {
    return false;
  }
}
