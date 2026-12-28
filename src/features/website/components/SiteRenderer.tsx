import type { SiteData } from '../site';
import { ClassicTemplate } from './templates/ClassicTemplate';
import { CourtyardTemplate } from './templates/CourtyardTemplate';
import { HorizonTemplate } from './templates/HorizonTemplate';

/** A hotel's site in its template (Unit 10.1): the preview now, the public pages from Unit 10.2. */
export function SiteRenderer(props: { data: SiteData }) {
  switch (props.data.template) {
    case 'horizon':
      return <HorizonTemplate data={props.data} />;
    case 'courtyard':
      return <CourtyardTemplate data={props.data} />;
    default:
      return <ClassicTemplate data={props.data} />;
  }
}
