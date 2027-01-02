export function loginUrl(location: {
  pathname: string;
  search: string;
  hash: string;
}) {
  const returnPath = location.pathname + location.search + location.hash;
  return `/login?redirect=${encodeURIComponent(returnPath)}`;
}
