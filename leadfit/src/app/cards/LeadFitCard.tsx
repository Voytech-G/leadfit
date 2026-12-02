import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  CrmContext,
  CurrencyInput,
  DescriptionList,
  DescriptionListItem,
  Divider,
  ExtensionPointApiActions,
  Flex,
  LoadingSpinner,
  Select,
  Tag,
  Text,
  hubspot,
} from '@hubspot/ui-extensions';
import { CrmActionLink, useAssociations } from '@hubspot/ui-extensions/crm';

// Lead Fit card on the contact record (spec section 11). The card only shows
// and asks: the rating logic lives in the get_lead_fit function, so the same
// logic can serve the webhook path in Stage 5.
//
// States: loading, not checked yet, result, error, deal form, deal created.
// "Deal created" also covers a consultation booked earlier: the card reads the
// contact's associated deals, so a reload or a recheck does not offer a duplicate.

interface CardProps {
  context: CrmContext;
  actions: ExtensionPointApiActions<'crm.record.tab'>;
}

hubspot.extend<'crm.record.tab'>(({ context, actions }: CardProps) => (
  <LeadFitCard context={context} actions={actions} />
));

const DEAL_OBJECT_TYPE_ID = '0-3';
// Deals created by create_consultation_deal are named "Design consultation: ...".
const CONSULTATION_PREFIX = 'Design consultation:';

const PROJECT_TYPES = [
  { value: 'kitchen', label: 'Kitchen' },
  { value: 'bathroom', label: 'Bathroom' },
  { value: 'basement', label: 'Basement' },
  { value: 'addition', label: 'Addition' },
  { value: 'whole_home', label: 'Whole-home' },
];

type Rating = 'strong_fit' | 'check_budget' | 'out_of_area' | 'no_data';

const RATING_TAGS: Record<
  Rating,
  { label: string; variant: 'success' | 'warning' | 'error' | 'default' }
> = {
  strong_fit: { label: 'Strong fit', variant: 'success' },
  check_budget: { label: 'Check budget', variant: 'warning' },
  out_of_area: { label: 'Out of area', variant: 'error' },
  no_data: { label: 'No data', variant: 'default' },
};

const RESULT_PROPERTIES = [
  'leadfit_rating',
  'leadfit_reason',
  'leadfit_distance_miles',
  'leadfit_area_median_home_value',
  'leadfit_area_median_year_built',
  'leadfit_rrp_flag',
  'leadfit_checked_at',
];
const INPUT_PROPERTIES = [
  'firstname',
  'lastname',
  'zip',
  'country',
  'leadfit_project_type',
];

interface FitResult {
  rating: Rating;
  reason: string;
  distanceMiles: number | null;
  precision?: 'zip' | 'city' | null;
  medianHomeValue: number | null;
  medianYearBuilt: number | null;
  rrpFlag: boolean;
  checkedAt: string | null;
  projectType?: string | null;
  radiusMiles?: number;
}

interface FunctionResponse<T> {
  statusCode?: number;
  body?: T;
}
interface FitBody {
  ok: boolean;
  result?: FitResult;
  saved?: boolean;
  saveError?: string | null;
  error?: string;
}
interface DealBody {
  ok: boolean;
  dealId?: string;
  dealname?: string;
  error?: string;
}

type Status = 'loading' | 'ready' | 'checking' | 'error';

// Empty CRM properties come back as null (or ''), and Number(null) is 0, so
// "no value" has to be caught before converting.
const toNumber = (value?: string | null) => {
  if (value === undefined || value === null || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

// A stored datetime property comes back as epoch milliseconds ("1764620640000");
// a fresh function result has an ISO string. Both become a Date.
const toDate = (value: string) =>
  new Date(/^\d+$/.test(value) ? Number(value) : value);

// The stored result, so opening a contact costs no external calls.
function resultFromProperties(props: Record<string, string>): FitResult | null {
  if (!props.leadfit_rating) return null;
  return {
    rating: props.leadfit_rating as Rating,
    reason: props.leadfit_reason,
    distanceMiles: toNumber(props.leadfit_distance_miles),
    medianHomeValue: toNumber(props.leadfit_area_median_home_value),
    medianYearBuilt: toNumber(props.leadfit_area_median_year_built),
    rrpFlag: props.leadfit_rrp_flag === 'true',
    checkedAt: props.leadfit_checked_at || null,
  };
}

const projectLabel = (value?: string | null) =>
  PROJECT_TYPES.find((p) => p.value === value)?.label.toLowerCase() ||
  'remodel';

// "a kitchen project", "an addition project".
const aProject = (value?: string | null) => {
  const label = projectLabel(value);
  return `${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label} project`;
};

// Plain USD, for deal amounts.
const formatUsd = (value: number) => `$${value.toLocaleString('en-US')}`;

// Census area value: 2,000,000 is the ACS top code, i.e. "2M or more".
const formatMoney = (value: number | null) => {
  if (value === null) return 'not available';
  if (value >= 2000000) return '$2M or more';
  return `$${value.toLocaleString('en-US')}`;
};

const formatYear = (value: number | null) => {
  if (value === null) return 'not available';
  return value <= 1939 ? '1939 or earlier' : String(value);
};

const formatDistance = (result: FitResult) => {
  if (result.distanceMiles === null) return 'not available';
  const approx =
    result.precision === 'city' ? ' (approximate, city center)' : '';
  return `${result.distanceMiles} mi from the office${approx}`;
};

const formatCheckedAt = (iso: string | null, timeZone: string) => {
  if (!iso) return 'unknown';
  const date = toDate(iso);
  if (Number.isNaN(date.getTime())) return 'unknown';
  try {
    // The account's time zone, named, because HubSpot shows the same value in
    // the sidebar in the user's own time zone.
    return date.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    });
  } catch {
    return date.toISOString();
  }
};

// Plain-language explanation of every reason code from leadfit-core.js.
function reasonText(result: FitResult, projectType?: string | null): string {
  const project = aProject(result.projectType || projectType);
  switch (result.reason) {
    case 'fits':
      return `In the service area, and the area's median home value is above the usual budget line for ${project}.`;
    case 'area_value_below_threshold':
      return `In the service area, but the area's median home value is below the usual budget line for ${project}. Confirm the budget on the first call.`;
    case 'outside_service_area':
      return result.radiusMiles
        ? `Outside the ${result.radiusMiles}-mile service area.`
        : 'Outside the service area.';
    case 'missing_zip':
      return 'The contact has no valid 5-digit US ZIP code. Add the ZIP to the contact and check again.';
    case 'unsupported_country':
      return 'LeadFit only rates US addresses. Qualify this lead by hand.';
    case 'geocode_failed':
      return 'The ZIP code could not be found on the map. Check the ZIP and try again.';
    case 'missing_project_type':
      return 'In the service area, but the project type is missing. Pick it below to finish the check.';
    case 'area_data_unavailable':
      return 'In the service area, but the US Census has no area data for this ZIP (often a PO box ZIP). Ask about the budget on the first call.';
    default:
      return `Reason code: ${result.reason}`;
  }
}

const LeadFitCard = ({ context, actions }: CardProps) => {
  const [contact, setContact] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status>('loading');
  const [result, setResult] = useState<FitResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);
  const [pickedType, setPickedType] = useState<string | undefined>(undefined);
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [dealSaving, setDealSaving] = useState(false);
  const [dealError, setDealError] = useState<string | null>(null);
  const [createdDealId, setCreatedDealId] = useState<string | null>(null);
  const [bookAnother, setBookAnother] = useState(false);

  // Deals already associated with this contact (W4: CRM data in the card).
  const deals = useAssociations({
    toObjectType: DEAL_OBJECT_TYPE_ID,
    properties: ['dealname', 'amount', 'createdate'],
    pageLength: 100,
  });
  const latestConsultation = deals.results
    .filter((d) =>
      (d.properties.dealname || '').startsWith(CONSULTATION_PREFIX),
    )
    .sort((a, b) =>
      (b.properties.createdate || '').localeCompare(
        a.properties.createdate || '',
      ),
    )[0];

  const contactId = String(context.crm.objectId);

  // No synchronous setState here: the effect below calls it on mount, when the
  // status is already 'loading'. A retry sets 'loading' itself first.
  const loadStored = useCallback(() => {
    actions
      .fetchCrmObjectProperties([...INPUT_PROPERTIES, ...RESULT_PROPERTIES])
      .then((props) => {
        setContact(props);
        setResult(resultFromProperties(props));
        setStatus('ready');
      })
      .catch(() => {
        setError('The contact could not be loaded.');
        setStatus('error');
      });
  }, [actions]);

  useEffect(() => {
    loadStored();
    // Keep the inputs current when the rep edits them in the left sidebar.
    actions.onCrmPropertiesUpdate(INPUT_PROPERTIES, (props) => {
      setContact((prev) => ({ ...prev, ...props }));
    });
  }, [actions, loadStored]);

  const checkFit = async (projectType?: string) => {
    setStatus('checking');
    setError(null);
    setSaveWarning(null);
    try {
      const response = await hubspot.serverless<FunctionResponse<FitBody>>(
        'get_lead_fit',
        {
          parameters: { contactId, projectType },
          propertiesToSend: ['zip', 'country', 'leadfit_project_type'],
        },
      );
      const body = response?.body;
      if (!body?.ok || !body.result) {
        setError(body?.error || 'Lead Fit could not be checked right now.');
        setStatus('error');
        return;
      }
      setResult(body.result);
      setSaveWarning(
        body.saved === false
          ? body.saveError || 'The result was not saved.'
          : null,
      );
      if (projectType)
        setContact((prev) => ({ ...prev, leadfit_project_type: projectType }));
      setCreatedDealId(null);
      setDealError(null);
      setStatus('ready');
      // Show the freshly written leadfit_* values in the rest of the record.
      actions.refreshObjectProperties();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Lead Fit could not be checked right now.',
      );
      setStatus('error');
    }
  };

  const bookConsultation = async () => {
    if (dealSaving || !amount || amount <= 0) return;
    setDealSaving(true);
    setDealError(null);
    try {
      const response = await hubspot.serverless<FunctionResponse<DealBody>>(
        'create_consultation_deal',
        {
          parameters: {
            contactId,
            amount,
            projectType: result?.projectType || contact.leadfit_project_type,
            contactName: [contact.firstname, contact.lastname]
              .filter(Boolean)
              .join(' '),
          },
        },
      );
      const body = response?.body;
      if (body?.ok && body.dealId) {
        setCreatedDealId(body.dealId);
        setBookAnother(false);
        setAmount(undefined);
        // Re-read the associations so the new deal survives a recheck.
        deals.refetch();
      } else {
        setDealError(body?.error || 'The deal could not be created.');
      }
    } catch (err) {
      setDealError(
        err instanceof Error ? err.message : 'The deal could not be created.',
      );
    } finally {
      setDealSaving(false);
    }
  };

  // 1. Loading
  if (status === 'loading') return <LoadingSpinner label="Loading Lead Fit" />;
  if (status === 'checking')
    return <LoadingSpinner label="Checking the service area and Census data" />;

  // 4. Error
  if (status === 'error') {
    return (
      <Flex direction="column" gap="sm">
        <Alert title="Lead Fit check failed" variant="danger">
          {error}
        </Alert>
        <Button
          onClick={() => {
            if (Object.keys(contact).length > 0) {
              checkFit();
            } else {
              setStatus('loading');
              loadStored();
            }
          }}
        >
          Try again
        </Button>
      </Flex>
    );
  }

  const projectType = contact.leadfit_project_type;
  const needsProjectType =
    !projectType || result?.reason === 'missing_project_type';

  const projectTypePicker = (
    <Flex direction="row" gap="sm" align="end">
      <Select
        label="Project type"
        name="projectType"
        placeholder="Pick a project type"
        options={PROJECT_TYPES}
        value={pickedType}
        onChange={(value) => setPickedType(String(value))}
      />
      <Button onClick={() => checkFit(pickedType)} disabled={!pickedType}>
        Save and check
      </Button>
    </Flex>
  );

  // 2. Not checked yet
  if (!result) {
    return (
      <Flex direction="column" gap="sm">
        <Text>
          {
            "This lead has not been checked yet. Lead Fit compares the contact's ZIP code with your service area and with US Census home values for that area."
          }
        </Text>
        {needsProjectType ? (
          projectTypePicker
        ) : (
          <Button onClick={() => checkFit()}>Check fit</Button>
        )}
      </Flex>
    );
  }

  // 3. Result
  const tag = RATING_TAGS[result.rating] || RATING_TAGS.no_data;
  const canBook =
    result.rating === 'strong_fit' || result.rating === 'check_budget';

  return (
    <Flex direction="column" gap="sm">
      <Flex direction="row" gap="xs" align="center">
        <Tag variant={tag.variant}>{tag.label}</Tag>
        {projectType && result.reason !== 'missing_project_type' && (
          <Text inline>for {aProject(projectType)}</Text>
        )}
      </Flex>
      <Text>{reasonText(result, projectType)}</Text>

      <DescriptionList direction="row">
        <DescriptionListItem label="Distance">
          <Text>{formatDistance(result)}</Text>
        </DescriptionListItem>
        <DescriptionListItem label="Area median home value">
          <Text>{formatMoney(result.medianHomeValue)}</Text>
        </DescriptionListItem>
        <DescriptionListItem label="Area median year built">
          <Text>{formatYear(result.medianYearBuilt)}</Text>
        </DescriptionListItem>
        <DescriptionListItem label="Checked">
          <Text>
            {formatCheckedAt(result.checkedAt, context.portal.timezone)}
          </Text>
        </DescriptionListItem>
      </DescriptionList>

      {result.rrpFlag && (
        <Alert title="Older housing area" variant="warning">
          {
            "Most homes around this ZIP were built before 1978. Check this house's year built: EPA lead-safe (RRP) rules apply to renovation work in pre-1978 homes."
          }
        </Alert>
      )}

      {saveWarning && (
        <Alert title="Result not saved to the contact" variant="warning">
          {saveWarning}
        </Alert>
      )}

      {needsProjectType ? (
        projectTypePicker
      ) : (
        <Flex direction="row" gap="sm">
          <Button variant="secondary" onClick={() => checkFit()}>
            Recheck
          </Button>
        </Flex>
      )}

      {(canBook || latestConsultation) && <Divider />}

      {/* 6. Deal created (now, or earlier and found in the associations) */}
      {createdDealId ? (
        <Alert title="Design consultation booked" variant="success">
          The deal is on this contact.{' '}
          <CrmActionLink
            actionType="RECORD_APP_LINK"
            actionContext={{
              objectTypeId: DEAL_OBJECT_TYPE_ID,
              objectId: Number(createdDealId),
              includeEschref: true,
            }}
          >
            Open the deal
          </CrmActionLink>
        </Alert>
      ) : (
        latestConsultation &&
        !bookAnother && (
          <Alert title="Design consultation already booked" variant="info">
            {latestConsultation.properties.dealname}
            {latestConsultation.properties.amount
              ? `, ${formatUsd(Number(latestConsultation.properties.amount))}`
              : ''}
            .{' '}
            <CrmActionLink
              actionType="RECORD_APP_LINK"
              actionContext={{
                objectTypeId: DEAL_OBJECT_TYPE_ID,
                objectId: latestConsultation.toObjectId,
                includeEschref: true,
              }}
            >
              Open the deal
            </CrmActionLink>
          </Alert>
        )
      )}

      {canBook && !createdDealId && latestConsultation && !bookAnother && (
        <Flex direction="row" gap="sm">
          <Button variant="secondary" onClick={() => setBookAnother(true)}>
            Book another consultation
          </Button>
        </Flex>
      )}

      {canBook && deals.isLoading && !latestConsultation && (
        <LoadingSpinner label="Checking existing deals" />
      )}

      {/* 5. Deal form */}
      {canBook &&
        !createdDealId &&
        !deals.isLoading &&
        (!latestConsultation || bookAnother) && (
          <Flex direction="column" gap="sm">
            <CurrencyInput
              label="Estimated project value"
              name="amount"
              currency="USD"
              precision={0}
              min={1}
              value={amount}
              onChange={(value) => setAmount(value)}
              description="Becomes the amount on the Design consultation deal."
            />
            <Button
              variant="primary"
              onClick={bookConsultation}
              disabled={dealSaving || !amount || amount <= 0}
            >
              {dealSaving ? 'Booking…' : 'Book design consultation'}
            </Button>
            {dealError && (
              <Alert title="The consultation was not booked" variant="danger">
                {dealError}
              </Alert>
            )}
          </Flex>
        )}
    </Flex>
  );
};
