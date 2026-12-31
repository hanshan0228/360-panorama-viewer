import { useTranslation } from '../../utils/i18n';
import { commerceMessages } from '../../utils/commerceTranslations';

export function RenewalTerms({
  amountCents,
  cycle,
  id,
  gateway = 'both',
}: {
  amountCents: number;
  cycle: 'monthly' | 'yearly';
  id?: string;
  gateway?: 'waffo' | 'paypal' | 'both';
}) {
  const t = useTranslation(commerceMessages);
  const interval = cycle === 'yearly' ? t('each year') : t('each month');
  const termsLine = gateway === 'paypal'
    ? t('Review the first charge date on PayPal before approval. Cancel before your next billing date from Pricing → Manage subscription or PayPal Automatic Payments. Purchased credits remain.')
    : gateway === 'waffo'
      ? t('Review the exact renewal schedule at checkout before confirming. Cancel before your next billing date from your billing receipt or account. Purchased credits remain.')
      : t('Review the first charge date at checkout before confirming (Card / Apple Pay / Google Pay via Waffo, or PayPal). Cancel automatic renewal before your next billing date. Purchased credits remain.');
  return <div id={id} className="space-y-2 text-sm text-cyan-100">
    <p>{t('{amount} USD {interval}. Automatically renews until cancelled.')
      .replace('{amount}', `$${(amountCents / 100).toFixed(2)}`)
      .replace('{interval}', interval)}</p>
    <p>{termsLine}</p>
  </div>;
}
