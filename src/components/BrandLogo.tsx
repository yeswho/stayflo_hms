/**
 * A hotel group's own logo (Unit 7.4). A plain img on purpose: the file is private, served by the app at
 * /dashboard/branding/logo (or a just-picked local file), at a size only the image knows, so next/image's
 * resizing and placeholder would add nothing.
 */
export function BrandLogo(props: { src: string; alt?: string; className?: string }) {
  // eslint-disable-next-line next/no-img-element
  return <img src={props.src} alt={props.alt ?? ''} className={props.className} />;
}
