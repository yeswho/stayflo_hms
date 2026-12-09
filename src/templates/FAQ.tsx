import { useTranslations } from 'next-intl';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Section } from '@/features/landing/Section';

const FAQ_ITEMS = ['multi_property', 'nepal', 'migration'] as const;

export const FAQ = () => {
  const t = useTranslations('FAQ');

  return (
    <Section>
      <Accordion type="multiple" className="w-full">
        {FAQ_ITEMS.map(item => (
          <AccordionItem key={item} value={item}>
            <AccordionTrigger>{t(`${item}_question`)}</AccordionTrigger>
            <AccordionContent>{t(`${item}_answer`)}</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </Section>
  );
};
