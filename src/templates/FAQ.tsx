import { useTranslations } from 'next-intl';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { sectionHeading } from './landing';
import { Wrap } from './Wrap';

const FAQ_ITEMS = ['multi_property', 'countries', 'migration', 'trial', 'payment'] as const;

export const FAQ = () => {
  const t = useTranslations('FAQ');

  return (
    <section id="faq" className="scroll-mt-14 border-b">
      <Wrap className="
        grid gap-10 py-20
        sm:py-28
        lg:grid-cols-[2fr_3fr] lg:gap-20
      "
      >
        <h2 className={sectionHeading}>{t('title')}</h2>
        <Accordion type="multiple" className="w-full border-t">
          {FAQ_ITEMS.map(item => (
            <AccordionItem key={item} value={item}>
              <AccordionTrigger className="py-5 text-base">{t(`${item}_question`)}</AccordionTrigger>
              <AccordionContent className="
                text-base/7 text-pretty text-muted-foreground
              "
              >
                {t(`${item}_answer`)}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </Wrap>
    </section>
  );
};
