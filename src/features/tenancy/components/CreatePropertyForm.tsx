'use client';

import type { PropertyFormValues } from './propertyFormValues';
import type { ActionCall, ActionResult } from '@/server/action';
import { useState } from 'react';
import { useRouter } from '@/libs/I18nNavigation';
import { PropertyForm } from './PropertyForm';
import { NEW_PROPERTY_DEFAULTS } from './propertyFormValues';

type CreateProperty = (call: ActionCall<'org'>) => Promise<ActionResult<{ id: string; slug: string; businessDate: string }>>;

/** Creates a property, then opens it or continues its setup. One idempotency key per form, so a retried submit can't create two. */
export function CreatePropertyForm(props: {
  createProperty: CreateProperty;
  /** Once created: open the property, or continue in the setup wizard (/dashboard/setup, Unit 7.2). */
  then?: 'open' | 'setup';
  /** Inside the setup wizard's own frame. */
  bare?: boolean;
}) {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  return (
    <PropertyForm
      mode="create"
      bare={props.bare}
      initial={NEW_PROPERTY_DEFAULTS}
      onSubmit={(values: PropertyFormValues) => props.createProperty({ input: values, idempotencyKey })}
      onSaved={values => router.push(props.then === 'setup' ? `/dashboard/setup?property=${values.slug}` : `/dashboard/${values.slug}`)}
    />
  );
}
