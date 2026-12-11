import { useParticipantBusinesses } from '../../hooks/useParticipantBusinesses';
import { useQuery } from '@tanstack/react-query';
import { useEventInvestors } from '../../hooks/useEventInvestors';
import EventInvestorShowcase from './EventInvestorShowcase';
import { investorShowcaseCopy } from './investorShowcaseCopy';
import {onlineConfig} from '../../../supabase/functions/_shared/onlineExperience';
import {checkedMeetingUrl,meetingIsOnline} from '../../utils/onlineMeeting';
import OnlineMeetingJoin from './OnlineMeetingJoin';
import { resolveAgendaTimeZone } from '../../utils/agendaDates';
import { networkingTimeZone } from '../../utils/networkingSchedule';
import MeetingPassModal from './MeetingPassModal';
import { meetingLink, qrImageUrl } from '../../utils/meetingQr';
import ParticipantCard from './ParticipantCard';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Landmark,
  Calendar,
  UserPlus,
  Sparkles,
  Video,
  MapPin,
  Clock,
  Users,
  Mail,
  X,
  Check,
  ChevronDown,
  MessageSquare,
  Trash2,
  Target,
  Building2,
  TrendingUp,
  Eye,
  QrCode
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { toast } from 'sonner';
import { sanitizeError } from '../../utils/errorHandler';
import { createNotification } from '../../lib/notifications';
import { respondToProtectedMeeting } from '../../lib/investorReview';
import { useI18n } from '../../i18n/I18nContext';
import { useMessageThread } from '../../hooks/useMessageThread';
import UserMessagesCenter from '../messaging/UserMessagesCenter';
import BookMeetingModal from './BookMeetingModal';
import InvestorReviewRequests from './InvestorReviewRequests';
import EventNetworkingPeople from './EventNetworkingPeople';
import MeetingAvailability from './MeetingAvailability';
import NetworkingProfileCard from './NetworkingProfileCard';
import { networkingErrorKey } from '../../utils/networkingErrors';
import { loadEventNetworkingParticipants } from '../../lib/eventNetworkingParticipants';
import { sendPlatformEmail, sendEmail, generateMeetingConfirmationEmailHtml, sendMeetingConfirmationEmails, sendMeetingCancelledEmail, sendConnectionRequestEmail, sendConnectionAcceptedEmail } from '../../lib/email';

const MATCHES_TABLE = 'b2b_matches';
const REQUESTS_TABLE = 'b2b_requests';
const CONNECTIONS_TABLE = 'b2b_connections';
const MEETINGS_TABLE = 'event_b2b_meetings';

type TabType = 'investors' | 'availability' | 'people' | 'schedule' | 'matches' | 'requests';

interface Meeting {
  id: string;
  time: string;
  name: string;
  avatar?: string;
  status: 'confirmed' | 'pending' | 'cancelled' | 'completed';
  location: string;
  type: 'video' | 'in-person';
  event: string;
  profileId: string;
  eventId?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  onlineExperienceEnabled?: boolean;
  meetingUrl?: string;
  organizerId?: string;
  meetingFormat?: 'video' | 'in-person' | 'hybrid';
  qrCodeUrl?: string;
  timeZone?: string;
  attendeeAId?: string | null;
  attendeeBId?: string | null;
  isCurrentUserA?: boolean;
}

interface Match {
  id: string;
  name: string;
  title: string;
  company: string;
  avatar?: string;
  score: number;
  reason: string;
  tags: string[];
  status: 'new' | 'pending' | 'dismissed';
  requestStatus?: Request['status'];
  profileId: string;
  eventId?: string | null;
}

interface Request {
  id: string;
  name: string;
  title: string;
  company: string;
  avatar?: string;
  message: string;
  date: string;
  type: 'received' | 'sent';
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'cancelled';
  profileId: string;
  eventId?: string | null;
}

interface Connection {
  id: string;
  name: string;
  title: string;
  company: string;
  avatar?: string;
  dateConnected: string;
  event: string;
  profileId: string;
  eventId?: string | null;
}

interface UserB2BCenterProps {
  /**
   * When provided, scopes the entire networking surface to a single event:
   * every data query is filtered with `.eq('event_id', eventId)` and the
   * component opens on participant discovery alongside matches, connections,
   * meetings and messages, with no global app chrome. When omitted the
   * component behaves exactly as before (member-wide global view).
   */
  eventId?: string;
  /**
   * Hint that this is the hidden per-event guest identity. Suppresses
   * off-surface navigation (view-profile / global messages) so the guest
   * never leaves the single-event surface.
   */
  guest?: boolean;
  embedded?: boolean;
  networkingEvents?: Array<{ id: string; name: string }>;
  onNetworkingEventChange?: (eventId: string) => void;
}

export default function UserB2BCenter({ eventId, guest = false, embedded = false, networkingEvents, onNetworkingEventChange }: UserB2BCenterProps = {}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { t, locale } = useI18n();
  // Single-event scope flag. Backward-compatible: with no eventId the
  // component runs the original global (cross-event) aggregation.
  const scopedEventId = eventId || null;
  const navigation = useQuery({
    queryKey: ['event-navigation', scopedEventId],
    enabled: !!scopedEventId,
    queryFn: async () => {
      const { data, error } = await supabase.from('events')
        .select('navigation:branding_settings->navigation').eq('id', scopedEventId!).single();
      if (error) throw error;
      return data.navigation?.showInvestors !== false;
    }
  });
  const showInvestors = navigation.data === true;
  const [requestedTab, updateActiveTab] = useState<TabType>(eventId ? 'people' : 'schedule');
  const activeTab = requestedTab === 'investors' && !showInvestors ? 'people' : requestedTab;
  const setActiveTab = (tab: TabType) => {
    updateActiveTab(tab);
    if (tab === 'schedule') void loadNetworkingData(true);
    setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('tab', tab); next.delete('meetingId'); return next; }, { replace: true });
  };
  const [highlightedMeetingId, setHighlightedMeetingId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState('all');
  const [showPastMeetings, setShowPastMeetings] = useState(true);
  const [showSentRequests, setShowSentRequests] = useState(false);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const networkingLoadVersion = useRef(0);
  const [counterNow, setCounterNow] = useState(() => Date.now());
  const [matches, setMatches] = useState<Match[]>([]);
  const [receivedRequests, setReceivedRequests] = useState<Request[]>([]);
  const [sentRequests, setSentRequests] = useState<Request[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [eventOptions, setEventOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [currentUserName, setCurrentUserName] = useState(t('networking.defaults.someone'));

  // Meeting Modal State
  const [isMeetingModalOpen, setIsMeetingModalOpen] = useState(false);
  const [meetingTarget, setMeetingTarget] = useState<{ id: string; name: string; avatar?: string | null } | null>(null);
  const [activeMeeting, setActiveMeeting] = useState<Meeting | null>(null);
  const [activeMeetingEventId, setActiveMeetingEventId] = useState<string | undefined>(undefined);
  const [qrModalMeeting, setQrModalMeeting] = useState<Meeting | null>(null);
  const cancellationInFlight = useRef(false);
  const confirmationInFlight = useRef(false);
  const [cancellingMeetingId, setCancellingMeetingId] = useState<string | null>(null);

  // Guest in-surface messaging: guests are locked to the single-event surface
  // and cannot use the global /messages page, so we open the messaging UI in a
  // modal overlay focused on the just-created thread instead of navigating.
  const [guestMessageThreadId, setGuestMessageThreadId] = useState<string | null>(null);

  const { getOrCreateThread, loading: connecting } = useMessageThread();

  const formatTime = (value?: string | null, timeZone?: string) => {
    if (!value) return t('networking.common.tbd');
    return new Date(value).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone: resolveAgendaTimeZone(timeZone) });
  };

  const formatDate = (value: string, timeZone?: string) =>
    new Date(value).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: resolveAgendaTimeZone(timeZone) });

  const formatRelative = (value: string) => {
    const diffMs = Date.now() - new Date(value).getTime();
    if (Number.isNaN(diffMs)) return '';
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return t('networking.relative.justNow');
    if (minutes < 60) {
      return minutes === 1
        ? t('networking.relative.minute')
        : t('networking.relative.minutes', { count: minutes });
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
      return hours === 1
        ? t('networking.relative.hour')
        : t('networking.relative.hours', { count: hours });
    }
    const days = Math.floor(hours / 24);
    return days === 1
      ? t('networking.relative.day')
      : t('networking.relative.days', { count: days });
  };

  const getOtherProfileId = (aId: string, bId: string) => (aId === user?.id ? bId : aId);

  const toMeetingStatus = (status?: string | null): Meeting['status'] => {
    const s = String(status || '').toLowerCase();
    if (s === 'cancelled') return 'cancelled';
    if (s === 'confirmed') return 'confirmed';
    if (s === 'completed') return 'completed';
    return 'pending';
  };

  const getMeetingStatusLabel = (status: Meeting['status']) => {
    if (status === 'confirmed') return t('networking.status.confirmed');
    if (status === 'pending') return t('networking.status.pending');
    if (status === 'completed') return t('networking.status.completed');
    return t('networking.status.cancelled');
  };

  const getMatchColor = (score: number) => {
    if (score >= 90) return '#10B981'; // Green
    if (score >= 80) return '#0684F5'; // Blue
    return '#F59E0B'; // Orange
  };

  const loadNetworkingData = async (background = false) => {
    if (!user?.id) return;
    const version = ++networkingLoadVersion.current;
    try {
      // 1. Get user's attendee IDs
      let myAttendeeIds: string[] = [];
      const { data: myAttendees } = await supabase
        .from('event_attendees')
        .select('id')
        .eq('profile_id', user.id);

      myAttendeeIds = (myAttendees || []).map(a => a.id);

      // 2. Fetch all networking data in parallel
      // Build meetings query: profile-based + attendee-based for full coverage
      const meetingsOrFilters = [`profile_a_id.eq.${user.id},profile_b_id.eq.${user.id},organizer_id.eq.${user.id}`];
      if (myAttendeeIds.length > 0) {
        // Also fetch by attendee IDs for edge cases where profile_id columns may not be set
        myAttendeeIds.forEach(aid => {
          meetingsOrFilters.push(`attendee_a_id.eq.${aid}`);
          meetingsOrFilters.push(`attendee_b_id.eq.${aid}`);
        });
      }

      // Build the per-table queries, applying a single-event scope when
      // `scopedEventId` is set. All four scoped tables carry an `event_id`
      // column, so we narrow with `.eq('event_id', scopedEventId)`.
      let matchesQuery = supabase.from(MATCHES_TABLE).select('*').eq('profile_id', user.id);
      let receivedQuery = supabase.from(REQUESTS_TABLE).select('*').eq('recipient_id', user.id);
      let sentQuery = supabase.from(REQUESTS_TABLE).select('*').eq('sender_id', user.id);
      let connectionsQuery = supabase
        .from(CONNECTIONS_TABLE)
        .select('*')
        .or(`profile_a_id.eq.${user.id},profile_b_id.eq.${user.id}`);
      let meetingsQuery = supabase.from(MEETINGS_TABLE).select('*').or(meetingsOrFilters.join(','));

      if (scopedEventId) {
        matchesQuery = matchesQuery.eq('event_id', scopedEventId);
        receivedQuery = receivedQuery.eq('event_id', scopedEventId);
        sentQuery = sentQuery.eq('event_id', scopedEventId);
        connectionsQuery = connectionsQuery.eq('event_id', scopedEventId);
        meetingsQuery = meetingsQuery.eq('event_id', scopedEventId);
      }

      const [
        profileResult,
        matchesResult,
        receivedResult,
        sentResult,
        connectionsResult,
        meetingsResult,
        legacyResult
      ] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).single(),
        matchesQuery,
        receivedQuery,
        sentQuery,
        connectionsQuery,
        meetingsQuery,
        // Legacy meetings table has no reliable event scoping; skip it entirely
        // in single-event mode so we never surface cross-event rows.
        scopedEventId
          ? Promise.resolve({ data: [] })
          : supabase.from('b2b_meetings').select('*').then(r => r, () => ({ data: [] }))
      ]);

      if (version !== networkingLoadVersion.current) return;
      for (const result of [matchesResult, meetingsResult, receivedResult, sentResult, connectionsResult]) {
        if (result.error) throw result.error;
      }
      if (scopedEventId && !background) {
        try {
          matchesResult.data = await maybeGenerateMatches(matchesResult.data || []);
        } catch (error) {
          // Discovery failure must not hide existing meetings or requests.
          toast.error(sanitizeError(error, t('networking.errors.generateMatches')));
        }
      }

      // 3. Process Meetings
      const allRawMeetings = [
        ...(meetingsResult.data || []),
        ...(legacyResult?.data || [])
      ];

      const meetingsData = allRawMeetings.filter(m => {
        const isA = m.profile_a_id === user.id || (m.attendee_a_id && myAttendeeIds.includes(m.attendee_a_id));
        const isB = m.profile_b_id === user.id || (m.attendee_b_id && myAttendeeIds.includes(m.attendee_b_id));
        const isOrg = m.organizer_id === user.id;
        return isA || isB || isOrg;
      }).filter((m, i, self) => self.findIndex(x => x.id === m.id) === i);


      // 4. Collect all related IDs
      const profileIds = new Set<string>();
      const eventIds = new Set<string>();
      const attendeeIds = new Set<string>();

      matchesResult.data?.forEach(m => {
        if (m.matched_profile_id) profileIds.add(m.matched_profile_id);
        if (m.event_id) eventIds.add(m.event_id);
      });

      [...(receivedResult.data || []), ...(sentResult.data || [])].forEach(r => {
        const otherId = r.sender_id === user.id ? r.recipient_id : r.sender_id;
        if (otherId) profileIds.add(otherId);
        if (r.event_id) eventIds.add(r.event_id);
      });

      connectionsResult.data?.forEach(c => {
        const otherId = c.profile_a_id === user.id ? c.profile_b_id : c.profile_a_id;
        if (otherId) profileIds.add(otherId);
        if (c.event_id) eventIds.add(c.event_id);
      });

      meetingsData.forEach(m => {
        if (m.profile_a_id) profileIds.add(m.profile_a_id);
        if (m.profile_b_id) profileIds.add(m.profile_b_id);
        if (m.organizer_id) profileIds.add(m.organizer_id);
        if (m.event_id) eventIds.add(m.event_id);
        if (m.attendee_a_id) attendeeIds.add(m.attendee_a_id);
        if (m.attendee_b_id) attendeeIds.add(m.attendee_b_id);
      });

      // 5. Fetch Profile, Event, and Attendee details
      const cleanProfileIds = Array.from(profileIds).filter(id => !!id && id !== 'null');
      const cleanEventIds = Array.from(eventIds).filter(id => !!id && id !== 'null');
      const cleanAttendeeIds = Array.from(attendeeIds).filter(id => !!id && id !== 'null');

      // For OTHER participants we only ever read display columns — never
      // email or phone_number. In single-event / guest mode this is a hard
      // privacy requirement; we also apply it to the global view since these
      // rows are only used to render name/title/company/avatar anyway.
      const OTHER_PROFILE_COLUMNS = 'id, full_name, job_title, company, avatar_url';

      const [profilesData, eventsData, attendeesData, venueData] = await Promise.all([
        cleanProfileIds.length > 0
          ? supabase.from('profiles').select(OTHER_PROFILE_COLUMNS).in('id', cleanProfileIds)
          : { data: [] },
        cleanEventIds.length > 0
          ? supabase.from('events').select('id, name, timezone, attendee_settings, event_format, event_status, access_code, is_public').in('id', cleanEventIds)
          : { data: [] },
        cleanAttendeeIds.length > 0
          // Only the linked profile id and display name are consumed below —
          // never select attendee email/phone for other participants.
          ? supabase.from('event_attendees').select('id, profile_id, name').in('id', cleanAttendeeIds)
          : { data: [] },
        cleanEventIds.length > 0
          ? supabase.from('event_b2b_settings').select('event_id, venue_config').in('event_id', cleanEventIds)
          : { data: [] }
      ]);

      const profileMap: Record<string, any> = {};
      (profilesData.data || []).forEach(p => {
        profileMap[p.id] = {
          // No email fallback: the other-participant query above does not
          // select email/phone, so we never expose contact details here.
          name: p.full_name || t('networking.defaults.unknownUser'),
          title: p.job_title || t('networking.defaults.professional'),
          company: p.company || '',
          avatar: p.avatar_url
        };
      });

      const attendeeMap: Record<string, any> = {};
      (attendeesData.data || []).forEach(a => {
        attendeeMap[a.id] = a;
      });

      const eventsLookup: Record<string, string> = {};
      const eventTimeZones: Record<string, string> = {};
      const onlineEvents: Record<string, boolean> = {};
      (eventsData.data || []).forEach(e => {
        onlineEvents[e.id] = !!onlineConfig(e);
        eventsLookup[e.id] = e.name || t('networking.defaults.event');
        const venue = (Array.isArray(venueData.data) ? venueData.data : []).find(v => v.event_id === e.id)?.venue_config;
        eventTimeZones[e.id] = networkingTimeZone(e.id, venue, e.timezone);
      });
      if (version !== networkingLoadVersion.current) return;
      if (profileResult.data?.full_name) setCurrentUserName(profileResult.data.full_name);
      setCounterNow(Date.now());
      setEventOptions((eventsData.data || []).map(e => ({ id: e.id, name: e.name || t('networking.defaults.event') })));

      // 6. Map State
      setMatches((matchesResult.data || []).map(row => {
        const p = profileMap[row.matched_profile_id] || { name: t('networking.defaults.unknownUser'), title: t('networking.defaults.professional'), company: '' };
        return {
          id: row.id,
          profileId: row.matched_profile_id,
          name: p.name,
          title: p.title,
          company: p.company,
          avatar: p.avatar,
          score: row.score ?? 0,
          reason: row.reason || t('networking.matches.reasonFallback'),
          tags: Array.isArray(row.tags) ? row.tags : [],
          status: row.status || 'new',
          eventId: row.event_id || null
        };
      }));

      setReceivedRequests((receivedResult.data || []).map(row => ({
        id: row.id,
        profileId: row.sender_id,
        name: profileMap[row.sender_id]?.name || t('networking.defaults.unknownUser'),
        title: profileMap[row.sender_id]?.title || t('networking.defaults.professional'),
        company: profileMap[row.sender_id]?.company || '',
        avatar: profileMap[row.sender_id]?.avatar,
        message: row.message || t('networking.requests.defaultMessage'),
        date: formatRelative(row.created_at),
        type: 'received',
        status: row.status || 'pending',
        eventId: row.event_id || null
      })));

      setSentRequests((sentResult.data || []).map(row => ({
        id: row.id,
        profileId: row.recipient_id,
        name: profileMap[row.recipient_id]?.name || t('networking.defaults.unknownUser'),
        title: profileMap[row.recipient_id]?.title || t('networking.defaults.professional'),
        company: profileMap[row.recipient_id]?.company || '',
        avatar: profileMap[row.recipient_id]?.avatar,
        message: row.message || t('networking.requests.defaultMessage'),
        date: formatRelative(row.created_at),
        type: 'sent',
        status: row.status || 'pending',
        eventId: row.event_id || null
      })));

      setConnections((connectionsResult.data || []).map(row => {
        const otherId = row.profile_a_id === user.id ? row.profile_b_id : row.profile_a_id;
        return {
          id: row.id,
          profileId: otherId,
          name: profileMap[otherId]?.name || t('networking.defaults.unknownUser'),
          title: profileMap[otherId]?.title || t('networking.defaults.professional'),
          company: profileMap[otherId]?.company || '',
          avatar: profileMap[otherId]?.avatar,
          dateConnected: formatDate(row.created_at),
          event: row.event_id ? eventsLookup[row.event_id] || t('networking.defaults.event') : t('networking.defaults.generalNetworking'),
          eventId: row.event_id || null
        };
      }));

      const refreshedMeetings: Meeting[] = meetingsData.map(row => {
        const isCurrentUserA = row.profile_a_id === user.id ||
                               (row.attendee_a_id && myAttendeeIds.includes(row.attendee_a_id));

        const otherProfileId = isCurrentUserA
          ? (row.profile_b_id || attendeeMap[row.attendee_b_id]?.profile_id)
          : (row.profile_a_id || attendeeMap[row.attendee_a_id]?.profile_id);

        const otherAttendee = isCurrentUserA ? attendeeMap[row.attendee_b_id] : attendeeMap[row.attendee_a_id];
        const p = profileMap[otherProfileId || ''] || { name: otherAttendee?.name || t('networking.defaults.networkingMeeting'), avatar: null };

        const eventName = eventsLookup[row.event_id] || t('networking.defaults.event');
        const mDate = formatDate(row.start_at, eventTimeZones[row.event_id]);
        const mTime = formatTime(row.start_at, eventTimeZones[row.event_id]);

        const qrData = meetingLink(window.location.origin, row.id, row.event_id, user.id);
        const qrCodeUrl = qrImageUrl(qrData);

        return {
          id: row.id,
          profileId: otherProfileId || '',
          name: p.name,
          avatar: p.avatar,
          time: mTime,
          status: toMeetingStatus(row.status),
          location: row.location || (row.meta?.meeting_type === 'video' ? t('networking.meetings.videoCall') : t('networking.common.tbd')),
          type: row.meta?.meeting_type || 'in-person',
          event: eventName,
          eventId: row.event_id || null,
          startAt: row.start_at,
          endAt: row.end_at,
          onlineExperienceEnabled: !!onlineEvents[row.event_id],
          timeZone: eventTimeZones[row.event_id],
          organizerId: row.organizer_id || (isCurrentUserA ? user.id : otherProfileId),
          meetingFormat: row.meta?.meeting_format || (row.meta?.meeting_type === 'video' ? 'video' : 'in-person'),
          meetingUrl: row.meta?.video_url || (!onlineEvents[row.event_id] && row.meta?.meeting_type === 'video' ? `https://meet.jit.si/Eventra${row.id.replace(/-/g, '').slice(0, 12)}` : undefined),
          qrCodeUrl: row.status === 'confirmed' ? qrCodeUrl : undefined,
          attendeeAId: row.attendee_a_id || null,
          attendeeBId: row.attendee_b_id || null,
          isCurrentUserA
        };
      });
      setMeetings(refreshedMeetings);
      return refreshedMeetings;

    } catch (error: any) {
      if (version !== networkingLoadVersion.current) return;
      console.error('[Networking] CRITICAL ERROR:', error);
      if (!background) toast.error(sanitizeError(error, t('networking.errors.loadData')));
    }
  };

  const normalizeTokens = (value: any) => {
    if (!value) return [];
    if (Array.isArray(value)) {
      return value
        .flatMap((item) => (typeof item === 'string' ? item.split(',') : []))
        .map((item) => item.trim())
        .filter(Boolean);
    }
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }
    return [];
  };

  const extractProfileSignals = (profile: any) => {
    const b2b = profile?.b2b_profile || {};
    const professional = profile?.professional_data || {};
    const titleTokens = normalizeTokens(profile?.job_title || '');
    const departmentTokens = normalizeTokens(profile?.department || '');
    const companyTokens = normalizeTokens(profile?.company || '');
    const industryTokens = normalizeTokens(profile?.industry || '');
    const locationTokens = normalizeTokens(profile?.location || '');
    return {
      industries: [
        ...normalizeTokens(b2b.industries || b2b.industries_of_interest || professional.industriesOfInterest),
        ...industryTokens
      ],
      interests: normalizeTokens(b2b.interests || professional.interests),
      topics: normalizeTokens(b2b.meeting_topics || professional.meetingTopics),
      goals: normalizeTokens(b2b.meeting_goals || b2b.lookingFor),
      skills: normalizeTokens(b2b.skills || professional.skills),
      role: [...titleTokens, ...departmentTokens],
      company: companyTokens,
      location: locationTokens,
      yearsExperience: Number(profile?.years_experience || 0),
      companySize: normalizeTokens(profile?.company_size || ''),
      enabled: b2b.enabled !== false
    };
  };

  const calculateMatch = (
    selfSignals: ReturnType<typeof extractProfileSignals>,
    otherSignals: ReturnType<typeof extractProfileSignals>,
    tokenWeights: Record<string, number>,
    seed?: string
  ) => {
    const categories = [
      { key: 'industries', weight: 30 },
      { key: 'interests', weight: 25 },
      { key: 'topics', weight: 20 },
      { key: 'goals', weight: 15 },
      { key: 'skills', weight: 10 },
      { key: 'role', weight: 8 },
      { key: 'company', weight: 6 },
      { key: 'location', weight: 4 }
    ] as const;

    let totalScore = 0;
    let bestCategory: { key: string; shared: string[]; score: number } | null = null;
    const tagSet = new Map<string, string>();

    const toWeightedSet = (tokens: string[]) =>
      tokens.map((token) => ({
        raw: token,
        key: token.toLowerCase(),
        weight: tokenWeights[token.toLowerCase()] || 1
      }));

    for (const category of categories) {
      const userTokens = selfSignals[category.key];
      const otherTokens = otherSignals[category.key];
      if (userTokens.length === 0 || otherTokens.length === 0) continue;
      const userWeighted = toWeightedSet(userTokens);
      const otherWeighted = toWeightedSet(otherTokens);
      const userMap = new Map(userWeighted.map((item) => [item.key, item]));
      const otherMap = new Map(otherWeighted.map((item) => [item.key, item]));
      const sharedKeys = Array.from(userMap.keys()).filter((token) => otherMap.has(token));
      const shared = sharedKeys.map((key) => otherMap.get(key) || userMap.get(key));
      if (shared.length === 0) continue;
      const unionKeys = new Set([...userMap.keys(), ...otherMap.keys()]);
      const weightedIntersection = shared.reduce((sum, item) => sum + (item?.weight || 1), 0);
      const weightedUnion = Array.from(unionKeys).reduce((sum, key) => {
        return sum + (userMap.get(key)?.weight || otherMap.get(key)?.weight || 1);
      }, 0);
      const overlap = weightedUnion === 0 ? 0 : weightedIntersection / weightedUnion;
      const categoryScore = category.weight * overlap;
      totalScore += categoryScore;
      shared.forEach((item) => {
        if (!item) return;
        if (!tagSet.has(item.key)) {
          tagSet.set(item.key, item.raw);
        }
      });
      if (!bestCategory || categoryScore > bestCategory.score) {
        bestCategory = {
          key: category.key,
          shared: shared.map((item) => (item ? item.raw : '')).filter(Boolean),
          score: categoryScore
        };
      }
    }

    let proximityBonus = 0;
    if (selfSignals.yearsExperience && otherSignals.yearsExperience) {
      const diff = Math.abs(selfSignals.yearsExperience - otherSignals.yearsExperience);
      proximityBonus += diff <= 2 ? 6 : diff <= 5 ? 3 : 0;
    }
    if (selfSignals.companySize.length && otherSignals.companySize.length) {
      const overlap = selfSignals.companySize.some((size) =>
        otherSignals.companySize.some((other) => other.toLowerCase() === size.toLowerCase())
      );
      proximityBonus += overlap ? 4 : 0;
    }

    const selfSignalCount =
      selfSignals.industries.length +
      selfSignals.interests.length +
      selfSignals.topics.length +
      selfSignals.goals.length +
      selfSignals.skills.length +
      selfSignals.role.length +
      selfSignals.company.length +
      selfSignals.location.length;
    const otherSignalCount =
      otherSignals.industries.length +
      otherSignals.interests.length +
      otherSignals.topics.length +
      otherSignals.goals.length +
      otherSignals.skills.length +
      otherSignals.role.length +
      otherSignals.company.length +
      otherSignals.location.length;
    const signalBoost = Math.min(12, Math.round((selfSignalCount + otherSignalCount) / 6));
    const baseScore = Math.min(100, Math.round(totalScore + proximityBonus + signalBoost));
    const coveragePenalty =
      selfSignals.industries.length + selfSignals.interests.length + selfSignals.topics.length === 0
        ? 25
        : 0;
    let score = Math.max(10, baseScore - coveragePenalty);
    if (seed) {
      let hash = 0;
      for (let i = 0; i < seed.length; i += 1) {
        hash = (hash * 31 + seed.charCodeAt(i)) % 997;
      }
      const jitter = hash % 7;
      score = Math.min(100, score + jitter);
    }
    const tags = Array.from(tagSet.values()).slice(0, 4);
    let reason = 'Suggested based on your profile details.';
    if (bestCategory && bestCategory.shared.length > 0) {
      const label =
        bestCategory.key === 'industries'
          ? 'industry'
          : bestCategory.key === 'interests'
          ? 'interests'
          : bestCategory.key === 'topics'
          ? 'meeting topics'
          : bestCategory.key === 'goals'
          ? 'networking goals'
          : 'skills';
      const shared = bestCategory.shared.slice(0, 2).join(', ');
      reason = `Shared ${label} in ${shared}.`;
    }

    return { score, tags, reason };
  };

  const maybeGenerateMatches = async (existingMatches: Array<any>) => {
    if (!scopedEventId || !user?.id) return existingMatches;

    const participants = await loadEventNetworkingParticipants(scopedEventId);
    const selfProfile = participants.find(profile => profile.id === user.id);
    if (!selfProfile) return []; // Only opted-in event participants receive suggestions.
    const asMatchingProfile = (profile: (typeof participants)[number]) => ({
      ...profile,
      industry: profile.sector,
      b2b_profile: { interests: profile.interests }
    });
    const selfSignals = extractProfileSignals(asMatchingProfile(selfProfile));
    const others = participants.filter(profile => profile.id !== user.id).map(asMatchingProfile);

    const matchesToInsert: Array<any> = [];
    const fallbackCandidates: Array<any> = [];
    const tokenCounts: Record<string, number> = {};
    const totalProfiles = (others || []).length || 1;
    const addTokenCounts = (tokens: string[]) => {
      tokens.forEach((token) => {
        const key = token.toLowerCase();
        tokenCounts[key] = (tokenCounts[key] || 0) + 1;
      });
    };

    (others || []).forEach((profile: any) => {
      const signals = extractProfileSignals(profile);
      if (!signals.enabled) return;
      addTokenCounts([
        ...signals.industries,
        ...signals.interests,
        ...signals.topics,
        ...signals.goals,
        ...signals.skills,
        ...signals.role,
        ...signals.company,
        ...signals.location
      ]);
    });

    const tokenWeights: Record<string, number> = {};
    Object.entries(tokenCounts).forEach(([token, count]) => {
      const idf = Math.log((totalProfiles + 1) / (count + 1)) + 1;
      tokenWeights[token] = Number(idf.toFixed(3));
    });
    (others || []).forEach((profile: any) => {
      const otherSignals = extractProfileSignals(profile);
      if (!otherSignals.enabled) return;
      const { score, tags, reason } = calculateMatch(selfSignals, otherSignals, tokenWeights, `${user.id}:${profile.id}`);
      if (score >= 35) {
        matchesToInsert.push({
          profile_id: user.id,
          matched_profile_id: profile.id,
          score,
          reason,
          tags,
          status: 'new'
        });
      } else {
        const fallbackTags = [
          ...otherSignals.industries,
          ...otherSignals.interests,
          ...otherSignals.topics,
          ...otherSignals.skills,
          ...otherSignals.role
        ]
          .filter(Boolean)
          .slice(0, 3);
        fallbackCandidates.push({
          profile_id: user.id,
          matched_profile_id: profile.id,
          score: Math.max(10, score),
          reason: reason || 'Suggested based on overall profile signals.',
          tags: fallbackTags.length ? fallbackTags : ['Potential fit'],
          status: 'new'
        });
      }
    });

    // Rank the current event directory, including lower-scoring introductions.
    // A previously saved shortlist must not prevent discovery of new attendees.
    const ranked = [...matchesToInsert, ...fallbackCandidates].sort((a, b) => b.score - a.score || a.matched_profile_id.localeCompare(b.matched_profile_id));
    if (!ranked.length) return [];
    const known = new Map(existingMatches.map(match => [match.matched_profile_id, match]));
    const topMatches = ranked.filter(match => !known.has(match.matched_profile_id));
    if (!topMatches.length) return ranked.map(match => ({ ...known.get(match.matched_profile_id), score: match.score, reason: match.reason, tags: match.tags }));

    const { data: inserted, error } = await supabase
      .from(MATCHES_TABLE)
      .upsert(topMatches.map(match => ({ ...match, event_id: scopedEventId })), {
        onConflict: 'profile_id,matched_profile_id,event_id', ignoreDuplicates: true
      })
      .select('*');
    if (error) {
      toast.error(sanitizeError(error, t('networking.errors.generateMatches')));
      return [];
    }
    // Another tab may have generated these simultaneously. Read persisted rows
    // so ignored conflicts still render, without resetting dismissed matches.
    const { data: saved, error: readError } = await supabase.from(MATCHES_TABLE)
      .select('*').eq('profile_id', user.id).eq('event_id', scopedEventId);
    if (readError) throw readError;
    const persisted = new Map((saved || inserted || []).map(match => [match.matched_profile_id, match]));
    return ranked.map(match => ({ ...match, event_id: scopedEventId, ...persisted.get(match.matched_profile_id), score: match.score, reason: match.reason, tags: match.tags }));
  };

  const refreshExistingMatches = async (
    selfProfile: any,
    existingMatches: Array<any>,
    tokenWeights: Record<string, number>,
    profileLookup: Record<string, any>
  ) => {
    if (!selfProfile || existingMatches.length === 0) return;
    const scores = existingMatches.map((match) => match.score ?? 0);
    const uniqueScores = new Set(scores);
    if (uniqueScores.size > 2) return;
    const selfSignals = extractProfileSignals(selfProfile);
    const updates: Array<{ id: string; score: number; reason: string; tags: string[] }> = [];
    existingMatches.forEach((match) => {
      const otherProfile = profileLookup[match.matched_profile_id];
      if (!otherProfile) return;
      const otherSignals = extractProfileSignals(otherProfile);
      const { score, tags, reason } = calculateMatch(
        selfSignals,
        otherSignals,
        tokenWeights,
        `${selfProfile.id}:${otherProfile.id}`
      );
      updates.push({ id: match.id, score, reason, tags });
    });
    if (updates.length === 0) return;
    await Promise.all(
      updates.map((update) =>
        supabase
          .from(MATCHES_TABLE)
          .update({ score: update.score, reason: update.reason, tags: update.tags })
          .eq('id', update.id)
      )
    );
  };

  const safeNotify = async (input: Parameters<typeof createNotification>[0]) => {
    try {
      await createNotification(input);
    } catch (error) {
      console.error('Failed to create networking notification:', error);
      toast.warning(t('networking.notifications.platformFailed'));
    }
  };

  const handleScheduleMeeting = async (profileId: string, defaultEventId?: string | null, meeting?: Meeting | null, participantName?: string, avatar?: string | null) => {
    let resolvedProfileId = profileId;

    // If profileId is empty (bulk matches without profile IDs), resolve from attendee record
    if (!resolvedProfileId && meeting) {
      const otherAttendeeId = meeting.isCurrentUserA ? meeting.attendeeBId : meeting.attendeeAId;
      if (otherAttendeeId) {
        try {
          const { data: attendee } = await supabase
            .from('event_attendees')
            .select('profile_id')
            .eq('id', otherAttendeeId)
            .maybeSingle();
          if (attendee?.profile_id) {
            resolvedProfileId = attendee.profile_id;
          }
        } catch { /* fallback below */ }
      }
    }

    if (!resolvedProfileId) {
      toast.error(t('networking.errors.participantMissing'));
      return;
    }

    const name = participantName || profileNameMap.get(resolvedProfileId) || (meeting?.name) || t('networking.defaults.user');
    const existing = meetingByProfileId.get(resolvedProfileId) || meeting || null;

    // For unscheduled bulk matches (no start time), pass meeting ID but mark as unscheduled
    // so the modal updates the existing row but doesn't lock the type selection
    const isUnscheduled = existing && !existing.startAt && existing.status === 'pending';
    const meetingForModal = isUnscheduled
      ? { ...existing, meetingFormat: undefined, _isUnscheduled: true }
      : existing;

    setMeetingTarget({ id: resolvedProfileId, name, avatar });
    setActiveMeeting(meetingForModal);
    setActiveMeetingEventId(defaultEventId || existing?.eventId || undefined);
    setIsMeetingModalOpen(true);
  };

  const handleCancelMeeting = async (meetingId: string, profileId: string) => {
    const currentMeeting = meetings.find(meeting => meeting.id === meetingId);
    if (!user || !currentMeeting || cancellationInFlight.current) return;
    const canCancel = currentMeeting.status === 'confirmed' ||
      (currentMeeting.status === 'pending' && currentMeeting.organizerId === user.id);
    if (!canCancel) return;

    cancellationInFlight.current = true;
    setCancellingMeetingId(meetingId);
    try {
      if (await respondToProtectedMeeting(meetingId, currentMeeting.status, 'cancelled')) {
        toast.success(t('networking.toasts.meetingCancelled'));
        await loadNetworkingData();
        return;
      }
      // Check the saved transition before announcing success or sending notifications.
      // Matching the previous status also detects a stale card or concurrent change.
      const { data: cancelled, error } = await supabase
        .from(MEETINGS_TABLE)
        .update({ status: 'cancelled' })
        .eq('id', meetingId)
        .eq('status', currentMeeting.status)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (cancelled?.id !== meetingId) throw new Error(t('networking.errors.cancelMeeting'));
      if (Number(cancelled.notification_revision || 0) > 0) {
        toast.success(t('networking.toasts.meetingCancelled'));
        await loadNetworkingData();
        return;
      }

      const { data: meeting } = await supabase
        .from(MEETINGS_TABLE)
        .select('*, event:event_id(name, timezone), profile_a:profile_a_id(full_name, email), profile_b:profile_b_id(full_name, email)')
        .eq('id', meetingId).single();
      if (meeting) {
        const other = currentMeeting.isCurrentUserA ? meeting.profile_b : meeting.profile_a;
        if (other?.email) {
          const delivered = await sendMeetingCancelledEmail(other.email, {
            meetingId, recipientProfileId: profileId,
            recipientName: other.full_name || other.email,
            cancellerName: currentUserName,
            eventId: meeting.event_id, locale, timeZone: (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone)),

            eventName: meeting.event?.name || t('networking.defaults.event'),
            meetingDate: meeting.start_at ? formatDate(meeting.start_at, (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone))) : t('networking.common.toBeScheduled'),
            meetingTime: meeting.start_at ? formatTime(meeting.start_at, (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone))) : t('networking.common.tbd')
          });
          if (!delivered) toast.warning(t('networking.notifications.emailFailed'));
        }
      }

      if (profileId) {
        await safeNotify({
          recipient_id: profileId,
          type: 'action',
          title: t('networking.notifications.meetingCancelled.title'),
          body: t('networking.notifications.meetingCancelled.body', { name: currentUserName }),
          action_url: '/my-networking',
          actor_id: user.id
        });
      }
      toast.success(t('networking.toasts.meetingCancelled'));
      await loadNetworkingData();
    } catch (error) {
      toast.error(sanitizeError(error, t('networking.errors.cancelMeeting')));
    } finally {
      cancellationInFlight.current = false;
      setCancellingMeetingId(null);
    }
  };

  const handleConfirmMeeting = async (meetingId: string, otherProfileId: string) => {
    if (confirmationInFlight.current) return;
    confirmationInFlight.current = true;
    try {
      if (await respondToProtectedMeeting(meetingId, 'pending', 'confirmed')) {
        const fresh = await loadNetworkingData();
        const pass = fresh?.find(item => item.id === meetingId && item.status === 'confirmed');
        if (pass && !(pass.onlineExperienceEnabled && pass.meetingFormat === 'video')) setQrModalMeeting(pass);
        toast.success(t('networking.toasts.meetingConfirmed'));
        return;
      }
      // 1. Update status in database
      const { data: confirmed, error: updateError } = await supabase
        .from(MEETINGS_TABLE)
        .update({ status: 'confirmed' })
        .eq('id', meetingId)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();

      if (updateError) throw updateError;
      if (confirmed?.id !== meetingId) throw new Error(t('networkingScheduling.slotChanged'));


      // 2. Fetch full meeting details for email
      const { data: meeting, error: fetchError } = await supabase
        .from(MEETINGS_TABLE)
        .select(`
          *,
          event:event_id(id, name, timezone, attendee_settings, event_format, event_status, access_code, is_public),
          organizer:organizer_id(id, full_name, email),
          profile_a:profile_a_id(id, full_name, email),
          profile_b:profile_b_id(id, full_name, email)
        `)
        .eq('id', meetingId)
        .single();

      if (fetchError || !meeting) {
        console.error('Could not fetch meeting details for email:', fetchError);
      } else {
        // 2b. Auto-generate Jitsi link for video meetings without a custom URL
        let videoUrl = meeting.meta?.video_url || '';
        if ((meeting.meta?.meeting_type === 'video' || (!!onlineConfig(meeting.event) && meeting.meta?.meeting_format === 'hybrid')) && !videoUrl) {
          videoUrl = `https://meet.jit.si/Eventra${meetingId.replace(/-/g, '').slice(0, 12)}`;
          // Persist the auto-generated link so both participants see it
          const updatedMeta = { ...meeting.meta, video_url: videoUrl };
          const {error: roomError} = await supabase.from(MEETINGS_TABLE).update({ meta: updatedMeta }).eq('id', meetingId);
          if (roomError && onlineConfig(meeting.event)) { videoUrl = ''; toast.warning('The meeting is confirmed, but its room could not be saved. Contact the organizer.'); }
        }

        // 3. Prepare Email Data
        const eventName = meeting.event?.name || t('networking.defaults.event');
        const meetingDate = formatDate(meeting.start_at, (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone)));
        const meetingTime = formatTime(meeting.start_at, (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone)));
        const location = meeting.location || t('networking.common.tbd');

        // Identify participants
        const organizer = meeting.organizer || meeting.profile_a;
        const recipient = organizer?.id === meeting.profile_b?.id ? meeting.profile_a : meeting.profile_b;

        if (!meeting.notification_revision && organizer?.email && recipient?.email) {
          const deliveries = await sendMeetingConfirmationEmails({
            organizerEmail: organizer.email,
            organizerName: organizer.full_name || organizer.email,
            recipientEmail: recipient.email,
            recipientName: recipient.full_name || recipient.email,
            meetingDate,
            meetingTime,
            location,
            eventName,
            meetingId: meeting.id,
            status: 'confirmed',
            organizerProfileId: organizer.id, recipientProfileId: recipient.id,
            eventId: meeting.event_id, locale, timeZone: (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone)),
            videoUrl: videoUrl || undefined,
            onlineExperience: !!onlineConfig(meeting.event),
            meetingFormat: meeting.meta?.meeting_format || meeting.meta?.meeting_type
          });
          if (deliveries.some((delivered) => !delivered)) toast.warning(t('networking.notifications.emailFailed'));
        }
      }

      // Queued transitions already include both in-app notifications.
      if (!confirmed.notification_revision) await safeNotify({
        recipient_id: otherProfileId,
        type: 'action',
        title: t('networking.notifications.meetingConfirmed.title'),
        body: t('networking.notifications.meetingConfirmed.body', { name: currentUserName }),
        action_url: '/my-networking',
        actor_id: user?.id || null
      });

      const fresh = await loadNetworkingData();
      const pass = fresh?.find(item => item.id === meetingId && item.status === 'confirmed');
      if (pass && !(pass.onlineExperienceEnabled && pass.meetingFormat === 'video')) setQrModalMeeting(pass);
      toast.success(t('networking.toasts.meetingConfirmed'));
    } catch (error: any) {
      console.error('Error confirming meeting:', error);
      const key = networkingErrorKey(error);
      toast.error(key ? t(key) : sanitizeError(error, t('networkingScheduling.loadError')));
    } finally { confirmationInFlight.current = false; }
  };

  const handleDeclineMeeting = async (meetingId: string, profileId: string) => {
    try {
    if (await respondToProtectedMeeting(meetingId, 'pending', 'cancelled')) {
      toast.success(t('networking.toasts.meetingDeclined'));
      await loadNetworkingData();
      return;
    }
    const { data: cancelled, error: updateError } = await supabase.from(MEETINGS_TABLE)
      .update({ status: 'cancelled' }).eq('id', meetingId).eq('status', 'pending').select('*').maybeSingle();
    if (updateError || cancelled?.id !== meetingId) throw updateError || new Error(t('networking.errors.cancelMeeting'));

    if (Number(cancelled?.notification_revision || 0) > 0) {
      toast.success(t('networking.toasts.meetingDeclined'));
      await loadNetworkingData();
      return;
    }

    // Send decline email to the meeting organizer
    const { data: meeting } = await supabase
      .from(MEETINGS_TABLE)
      .select('*, event:event_id(name, timezone), profile_a:profile_a_id(full_name, email), profile_b:profile_b_id(full_name, email)')
      .eq('id', meetingId).single();
    if (meeting) {
      const isA = meeting.profile_a_id === user?.id;
      const other = isA ? meeting.profile_b : meeting.profile_a;
      if (other?.email) {
        const delivered = await sendMeetingCancelledEmail(other.email, {
            meetingId, recipientProfileId: profileId,
          recipientName: other.full_name || other.email,
          cancellerName: currentUserName,
          eventId: meeting.event_id, locale, timeZone: (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone)),
          eventName: meeting.event?.name || t('networking.defaults.event'),
          meetingDate: meeting.start_at ? formatDate(meeting.start_at, (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone))) : t('networking.common.toBeScheduled'),
          meetingTime: meeting.start_at ? formatTime(meeting.start_at, (meetings.find(item => item.id === meeting.id)?.timeZone || networkingTimeZone(meeting.event_id, null, meeting.event?.timezone))) : t('networking.common.tbd')
        });
        if (!delivered) toast.warning(t('networking.notifications.emailFailed'));
      }
    }

    await safeNotify({
      recipient_id: profileId,
      type: 'action',
      title: t('networking.notifications.meetingDeclined.title'),
      body: t('networking.notifications.meetingDeclined.body', { name: currentUserName }),
      action_url: '/my-networking',
      actor_id: user?.id || null
    });
    toast.success(t('networking.toasts.meetingDeclined'));
    await loadNetworkingData();
    } catch (error) {
      toast.error(sanitizeError(error, t('networking.errors.cancelMeeting')));
    }
  };

  const handleRemoveConnection = async (connectionId: string, profileId: string) => {
    const {error} = await supabase.rpc('remove_networking_connection',{p_connection:connectionId});
    if (error) { toast.error(t('networking.errors.sendRequest')); return; }
    await loadNetworkingData();
  };

  const handleConnect = async (matchId: string) => {
    if (!user?.id) return;
    const match = matches.find((item) => item.id === matchId);
    if (!match) return;
    const { error: insertError } = await supabase.from(REQUESTS_TABLE).insert([
      {
        sender_id: user.id,
        recipient_id: match.profileId,
        event_id: match.eventId,
        message: t('networking.requests.defaultMessage'),
        status: 'pending'
      }
    ]);
    if (insertError) {
      toast.error(insertError.message || t('networking.errors.sendRequest'));
      return;
    }
    await supabase.from(MATCHES_TABLE).update({ status: 'pending' }).eq('id', matchId);

    // Send connection request email
    const { data: recipientProfile } = await supabase
      .from('profiles').select('email, full_name, job_title, organization').eq('id', match.profileId).single();
    if (recipientProfile?.email) {
      const { data: senderProfile } = await supabase
        .from('profiles').select('job_title, organization').eq('id', user.id).single();
      sendConnectionRequestEmail(recipientProfile.email, {
        recipientProfileId: match.profileId,
        recipientName: recipientProfile.full_name || recipientProfile.email,
        senderName: currentUserName,
        senderJobTitle: senderProfile?.job_title || '',
        senderOrganization: senderProfile?.organization || ''
      }).catch(() => {});
    }

    setMatches((prev) => prev.map((m) => (m.id === matchId ? { ...m, status: 'pending' } : m)));
    toast.success(t('networking.toasts.requestSent'));
  };

  const handleDismiss = async (matchId: string) => {
    await supabase.from(MATCHES_TABLE).update({ status: 'dismissed' }).eq('id', matchId);
    setMatches((prev) => prev.map((m) => (m.id === matchId ? { ...m, status: 'dismissed' } : m)));
  };

  const handleAcceptRequest = async (requestId: string) => {
    if (!user?.id) return;
    const request = receivedRequests.find((item) => item.id === requestId);
    if (!request) return;
    await supabase.from(REQUESTS_TABLE).update({ status: 'accepted' }).eq('id', requestId);
    const [profileA, profileB] = [user.id, request.profileId].sort();
    await supabase.from(CONNECTIONS_TABLE).upsert(
      [{ profile_a_id: profileA, profile_b_id: profileB, event_id: request.eventId }],
      { onConflict: 'profile_a_id,profile_b_id' }
    );

    // Send connection accepted email to the requester
    const { data: requesterProfile } = await supabase
      .from('profiles').select('email, full_name').eq('id', request.profileId).single();
    if (requesterProfile?.email) {
      sendConnectionAcceptedEmail(requesterProfile.email, {
        recipientProfileId: request.profileId,
        requesterName: requesterProfile.full_name || requesterProfile.email,
        accepterName: currentUserName
      }).catch(() => {});
    }

    await loadNetworkingData();
  };

  const handleDeclineRequest = async (requestId: string) => {
    const request = receivedRequests.find((item) => item.id === requestId);
    await supabase.from(REQUESTS_TABLE).update({ status: 'declined' }).eq('id', requestId);
    if (request?.profileId) {
      const delivered = await sendPlatformEmail({kind:'connection_declined',entityId:request.profileId,channel:'bell'});
      if (!delivered) toast.warning(t('networking.notifications.platformFailed'));
    }
    await loadNetworkingData();
  };

  const handleWithdrawRequest = async (requestId: string) => {
    if (!user?.id) return;
    const request = sentRequests.find((item) => item.id === requestId);
    await supabase.from(REQUESTS_TABLE).update({ status: 'withdrawn' }).eq('id', requestId);
    if (request?.profileId) {
      let senderQuery = supabase
        .from(MATCHES_TABLE)
        .update({ status: 'new' })
        .eq('profile_id', user.id)
        .eq('matched_profile_id', request.profileId);
      let recipientQuery = supabase
        .from(MATCHES_TABLE)
        .update({ status: 'new' })
        .eq('profile_id', request.profileId)
        .eq('matched_profile_id', user.id);
      if (request.eventId) {
        senderQuery = senderQuery.eq('event_id', request.eventId);
        recipientQuery = recipientQuery.eq('event_id', request.eventId);
      } else {
        senderQuery = senderQuery.is('event_id', null);
        recipientQuery = recipientQuery.is('event_id', null);
      }
      await Promise.all([senderQuery, recipientQuery]);
      setMatches((prev) =>
        prev.map((match) =>
          match.profileId === request.profileId &&
          (request.eventId ? match.eventId === request.eventId : !match.eventId)
            ? { ...match, status: 'new' }
            : match
        )
      );
    }
    await loadNetworkingData();
  };

  const handleMessage = async (profileId: string) => {
    if (connecting) return;
    // Thread creation is inherently 1:1 and scoped to this guest's own
    // connections (which, in single-event mode, are already filtered to the
    // event) — it never broadens access. In guest mode we stay on-surface and
    // route to the event-scoped messages path instead of the global inbox.
    const threadId = await getOrCreateThread(profileId);
    if (threadId) {
      if (guest) {
        // Guests stay on-surface: open the messaging UI in an in-surface modal
        // focused on this thread rather than navigating off the single-event
        // surface (the global /messages route is off-limits for guests).
        setGuestMessageThreadId(threadId);
      } else {
        navigate('/messages', { state: { threadId } });
      }
    }
  };

  const handleViewProfile = (meeting: Meeting) => {
    // Guests must not leave the single-event surface or land on the global
    // profile route, so view-profile is a no-op in guest mode.
    if (guest) return;
    const attendeeId = meeting.isCurrentUserA ? meeting.attendeeBId : meeting.attendeeAId;
    // Event guests are intentionally hidden on /profile/:id. Keep the event
    // context so registered participants resolve through the event profile.
    if (meeting.eventId && (meeting.profileId || attendeeId)) {
      const participantPath = meeting.profileId ? `profile/${meeting.profileId}` : `participant/${attendeeId}`;
      navigate(`/event/${meeting.eventId}/${participantPath}?from=my-networking`);
    } else if (meeting.profileId) {
      navigate(`/profile/${meeting.profileId}`);
    }
  };

  const handleJoinCall = async (meeting: Meeting) => {
    if (!meeting.onlineExperienceEnabled) {
      if (meeting.meetingUrl) window.open(meeting.meetingUrl, '_blank', 'noopener,noreferrer');
      else toast.info(t('networking.errors.noMeetingLink'));
      return;
    }
    const popup = window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
    try {
      const {data: fresh,error} = await supabase.from(MEETINGS_TABLE)
        .select('status,start_at,end_at,meta,event_id,profile_a_id,profile_b_id,attendee_a_id,attendee_b_id').eq('id',meeting.id).maybeSingle();
      if (error || !fresh || fresh.event_id !== meeting.eventId) throw new Error('We couldn’t verify this meeting. Please refresh and try again.');
      let participant = !!user?.id && [fresh.profile_a_id,fresh.profile_b_id].includes(user.id);
      if (!participant && user?.id) {
        const ids = [fresh.attendee_a_id,fresh.attendee_b_id].filter(Boolean);
        if (ids.length) {
          const {data: attendees,error: attendeeError} = await supabase.from('event_attendees').select('id').in('id',ids).eq('profile_id',user.id);
          if (attendeeError) throw new Error('We couldn’t verify your meeting access. Please try again.');
          participant = !!attendees?.length;
        }
      }
      const url = checkedMeetingUrl(fresh,meeting.eventId,participant);
      if (popup) popup.location.href = url;
      else toast.info('Allow pop-ups for Eventra, then try joining again.');
    } catch (error) {
      popup?.close();
      loadNetworkingData();
      toast.error(error instanceof Error ? error.message : 'Unable to open this meeting. Please try again.');
    }
  };

  useEffect(() => {
    loadNetworkingData();
    return () => { networkingLoadVersion.current += 1; };
  }, [user?.id, t, scopedEventId]);

  // Handle ?meetingId= from email links — switch to schedule tab and highlight meeting
  useEffect(() => {
    const meetingIdParam = searchParams.get('meetingId');
    if (meetingIdParam) {
      updateActiveTab('schedule');
      setHighlightedMeetingId(meetingIdParam);
      // Scroll to the meeting card after render
      setTimeout(() => {
        const el = document.getElementById(`meeting-${meetingIdParam}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 500);
      // Clear highlight after 5 seconds
      setTimeout(() => setHighlightedMeetingId(null), 5000);
    } else {
      const tab = (searchParams.get('tab') === 'connections' ? 'matches' : searchParams.get('tab')) as TabType;
      if (['people', 'investors', 'schedule', 'matches', 'availability', 'requests'].includes(tab)) updateActiveTab(tab);
    }
  }, [searchParams, meetings]);

  useEffect(() => {
    if (!user?.id) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refreshing = false;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (refreshing) return;
        refreshing = true;
        try { await loadNetworkingData(true); } finally { refreshing = false; }
      }, 250);
    };
    const channel = supabase
      .channel(`b2b:${user.id}:${scopedEventId || 'all'}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: MATCHES_TABLE,
        filter: `profile_id=eq.${user.id}`
      }, refresh)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: REQUESTS_TABLE,
        filter: `recipient_id=eq.${user.id}`
      }, refresh)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: REQUESTS_TABLE,
        filter: `sender_id=eq.${user.id}`
      }, refresh)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: MEETINGS_TABLE,
        ...(scopedEventId ? { filter: `event_id=eq.${scopedEventId}` } : {})
      }, refresh)
      .subscribe();
    const interval = setInterval(() => { setCounterNow(Date.now()); refresh(); }, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      supabase.removeChannel(channel);
    };
  }, [user?.id, scopedEventId, t]);

  const participantBusinesses = useParticipantBusinesses(matches.map(m=>m.profileId));
  const eventInvestors = useEventInvestors(showInvestors ? scopedEventId || undefined : undefined, user?.id);

  const filteredMeetings = useMemo(() => {
    const now = new Date(counterNow);
    return meetings.filter((meeting) => {
      if (selectedEvent !== 'all' && meeting.eventId !== selectedEvent) return false;
      if (!showPastMeetings && meeting.startAt) {
        return new Date(meeting.startAt) >= now;
      }
      return true;
    });
  }, [meetings, selectedEvent, showPastMeetings, counterNow]);

  const pendingMeetingsCount = useMemo(
    () => filteredMeetings.filter(meeting => meeting.status === 'pending').length,
    [filteredMeetings]
  );

  const meetingsTodayCount = useMemo(() => {
    const today = new Date(counterNow);
    return meetings.filter((meeting) => {
      if (!meeting.startAt) return false;
      if (selectedEvent !== 'all' && meeting.eventId !== selectedEvent) return false;
      const date = new Date(meeting.startAt);
      if (Number.isNaN(date.getTime())) return false;
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: meeting.timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
      return (
        day.format(date) === day.format(today) &&
        meeting.status !== 'cancelled'
      );
    }).length;
  }, [meetings, selectedEvent, counterNow]);

  const meetingByProfileId = useMemo(() => {
    const map = new Map<string, Meeting>();
    meetings.forEach((meeting) => {
      if (meeting.status === 'cancelled') return;
      if (!map.has(meeting.profileId)) {
        map.set(meeting.profileId, meeting);
      }
    });
    return map;
  }, [meetings]);

  const profileNameMap = useMemo(() => {
    const map = new Map<string, string>();
    matches.forEach((match) => map.set(match.profileId, match.name));
    connections.forEach((connection) => map.set(connection.profileId, connection.name));
    receivedRequests.forEach((request) => map.set(request.profileId, request.name));
    sentRequests.forEach((request) => map.set(request.profileId, request.name));
    meetings.forEach((meeting) => map.set(meeting.profileId, meeting.name));
    return map;
  }, [matches, connections, receivedRequests, sentRequests, meetings]);

  const visibleReceivedRequests = useMemo(
    () => receivedRequests.filter((request) => request.status === 'pending'),
    [receivedRequests]
  );
  const visibleSentRequests = useMemo(
    () => sentRequests.filter((request) => request.status === 'pending'),
    [sentRequests]
  );

  const planningEventOptions = Array.from(new Map([
    ...(networkingEvents || []), ...eventOptions
  ].map(event => [event.id, event])).values());
  if (scopedEventId && !planningEventOptions.some(event => event.id === scopedEventId)) {
    planningEventOptions.push({ id: scopedEventId, name: t('networking.defaults.event') });
  }

  const newMatchesCount = useMemo(() => matches.filter(m => m.status === 'new').length, [matches]);
  const pendingRequestsCount = useMemo(
    () => visibleReceivedRequests.length,
    [visibleReceivedRequests]
  );

  return (
    <div className="networking-hub" style={{ backgroundColor: '#0B2641', minHeight: '100vh' }}>
      {/* Navbar spacer only for the member (global) view — the guest surface
          renders its own minimal header and has no global navbar. */}
      {!guest && !embedded && <div style={{ height: '72px' }} />}
      {/* Hero Header */}
      <div
        className="networking-hub__hero relative"
        style={{
          background: 'linear-gradient(180deg, rgba(6,132,245,0.1) 0%, transparent 100%)',
          padding: '40px 40px 20px 40px'
        }}
      >
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
          <div className="mb-8">
            <h1 style={{ fontSize: '32px', fontWeight: 700, color: '#FFFFFF', marginBottom: '8px' }}>
              {t('networking.title')}
            </h1>
            <p style={{ fontSize: '16px', color: '#94A3B8' }}>
              {t('networking.subtitle')}
            </p>
          </div>

          {/* Quick Stats Cards */}
          <InvestorReviewRequests key={eventId || 'global'} eventId={eventId} />
          <div className="networking-hub__stats grid grid-cols-3 gap-6">
            {/* Meetings Today */}
            <div
              className="rounded-xl p-6"
              style={{
                backgroundColor: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)'
              }}
            >
              <div className="flex items-center gap-4">
                <div
                  className="flex items-center justify-center rounded-xl"
                  style={{
                    width: '56px',
                    height: '56px',
                    backgroundColor: 'rgba(6, 132, 245, 0.2)'
                  }}
                >
                  <Calendar size={28} style={{ color: '#0684F5' }} />
                </div>
                <div>
                  <p style={{ fontSize: '32px', fontWeight: 700, color: '#FFFFFF', lineHeight: 1 }}>
                    {meetingsTodayCount}
                  </p>
                  <p style={{ fontSize: '14px', color: '#94A3B8', marginTop: '4px' }}>
                    {t('networking.stats.meetingsToday')}
                  </p>
                </div>
              </div>
            </div>

            {/* New Requests */}
            <div
              className="rounded-xl p-6"
              style={{
                backgroundColor: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)'
              }}
            >
              <div className="flex items-center gap-4">
                <div
                  className="flex items-center justify-center rounded-xl"
                  style={{
                    width: '56px',
                    height: '56px',
                    backgroundColor: 'rgba(245, 158, 11, 0.2)'
                  }}
                >
                  <UserPlus size={28} style={{ color: '#F59E0B' }} />
                </div>
                <div>
                  <p style={{ fontSize: '32px', fontWeight: 700, color: '#FFFFFF', lineHeight: 1 }}>
                    {pendingRequestsCount}
                  </p>
                  <p style={{ fontSize: '14px', color: '#94A3B8', marginTop: '4px' }}>
                    {t('networking.stats.newRequests')}
                  </p>
                </div>
              </div>
            </div>

            {/* AI Matches */}
            <div
              className="rounded-xl p-6"
              style={{
                backgroundColor: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)'
              }}
            >
              <div className="flex items-center gap-4">
                <div
                  className="flex items-center justify-center rounded-xl"
                  style={{
                    width: '56px',
                    height: '56px',
                    backgroundColor: 'rgba(168, 85, 247, 0.2)'
                  }}
                >
                  <Sparkles size={28} style={{ color: '#A855F7' }} />
                </div>
                <div>
                  <p style={{ fontSize: '32px', fontWeight: 700, color: '#FFFFFF', lineHeight: 1 }}>
                    {newMatchesCount}
                  </p>
                  <p style={{ fontSize: '14px', color: '#94A3B8', marginTop: '4px' }}>
                    {t('networking.stats.newMatches')}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="networking-hub__main" style={{ maxWidth: '1200px', margin: '0 auto', padding: '20px 40px 80px 40px' }}>
        {user && <NetworkingProfileCard profileId={user.id} />}
        <div className="networking-hub__tabs networking-tabs" aria-label={t('networking.title')}>
          {([
            ...(scopedEventId && showInvestors ? [{ id: 'investors', label: investorShowcaseCopy[locale].nav, icon: Landmark, count: 0 }] : []),
            ...(scopedEventId ? [{ id: 'people', label: t('networking.people.tab'), icon: Users, count: 0 }] : []),
            { id: 'schedule', label: t('networking.tabs.schedule'), icon: Calendar, count: pendingMeetingsCount },
            { id: 'matches', label: t('networking.tabs.matches'), icon: Sparkles, count: newMatchesCount },
            { id: 'availability', label: t('networkingScheduling.myAvailability'), icon: Clock, count: 0 },
            { id: 'requests', label: t('networking.tabs.requests'), icon: UserPlus, count: pendingRequestsCount }
          ]).map(tab => <button key={tab.id} onClick={() => setActiveTab(tab.id as TabType)} aria-pressed={activeTab === tab.id} aria-label={tab.label} aria-describedby={tab.id === 'schedule' && tab.count > 0 ? 'schedule-pending-count' : undefined}>
            <tab.icon size={18} /><span>{tab.label}</span>{tab.count > 0 && <span className={`networking-tab-count${tab.id === 'schedule' ? ' networking-tab-count--pending' : ''}`} id={tab.id === 'schedule' ? 'schedule-pending-count' : undefined} aria-hidden={tab.id === 'schedule' ? undefined : true} aria-label={tab.id === 'schedule' ? `${tab.count}: ${t('networking.status.pending')}` : undefined} title={tab.id === 'schedule' ? t('networking.status.pending') : undefined}>{tab.count}</span>}
          </button>)}
        </div>

        {/* Tab Content */}
        {activeTab === 'investors' && scopedEventId && user && <EventInvestorShowcase eventId={scopedEventId} onRequestMeeting={person => handleScheduleMeeting(person.id, scopedEventId, null, person.name, person.avatar)} />}
        {activeTab === 'people' && scopedEventId && user && (
          <EventNetworkingPeople eventId={scopedEventId} userId={user.id} showInvestors={showInvestors}
            onRequestMeeting={person => handleScheduleMeeting(person.id, scopedEventId, null, person.name, person.avatar)} />
        )}
        {user && activeTab === 'availability' && <MeetingAvailability eventId={eventId} profileId={user.id} initiallyOpen eventOptions={networkingEvents} onEventChange={onNetworkingEventChange} />}
        {activeTab === 'schedule' && (
          <div>
            {/* Filters */}
            <div className="networking-hub__filters networking-planning-filters">
              <label className="networking-planning-event">
                <span className="networking-planning-label"><Calendar size={17} />{t('networkingScheduling.chooseEvent')}</span>
                <span className="networking-planning-select">
                  <select value={scopedEventId || selectedEvent} onChange={e => {
                    if (scopedEventId && onNetworkingEventChange) onNetworkingEventChange(e.target.value);
                    else setSelectedEvent(e.target.value);
                  }}>
                    {!scopedEventId && <option value="all">{t('networking.filters.allEvents')}</option>}
                    {planningEventOptions.map(event => <option key={event.id} value={event.id}>{event.name}</option>)}
                  </select>
                  <ChevronDown size={22} aria-hidden="true" />
                </span>
                <span className="networking-planning-hint">{t('networkingExperience.planningEventHint')}</span>
              </label>
              <label className="networking-planning-past">
                <input type="checkbox" checked={showPastMeetings} onChange={e => setShowPastMeetings(e.target.checked)} />
                <span>{t('networking.filters.showPastMeetings')}</span>
              </label>
            </div>

            {/* Timeline */}
            <div className="space-y-6">
              {filteredMeetings.length > 0 ? (
                filteredMeetings.map((meeting) => (
                  <div key={meeting.id} id={`meeting-${meeting.id}`} className="networking-hub__meeting-row flex gap-6" style={highlightedMeetingId === meeting.id ? { outline: '2px solid #0684F5', outlineOffset: '4px', borderRadius: '12px', transition: 'outline 0.3s ease' } : undefined}>
                    {/* Time & Date */}
                    <div className="flex-shrink-0" style={{ width: '120px' }}>
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <Calendar size={14} style={{ color: '#0684F5' }} />
                          <span style={{ fontSize: '13px', fontWeight: 600, color: '#FFFFFF' }}>
                            {meeting.startAt ? formatDate(meeting.startAt, meeting.timeZone) : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Clock size={14} style={{ color: '#94A3B8' }} />
                          <span style={{ fontSize: '14px', fontWeight: 600, color: '#94A3B8' }}>
                            {meeting.time}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Meeting Card */}
                    <div
                      className="flex-1 rounded-xl p-5"
                      style={{
                        backgroundColor: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(255,255,255,0.1)'
                      }}
                    >
                      <div className="networking-hub__meeting-header flex items-start justify-between mb-3">
                        <div className="flex items-center gap-3 networking-hub__meeting-info">
                          {/* Avatar */}
                          <div
                            className="rounded-full flex items-center justify-center overflow-hidden"
                            style={{
                              width: '48px',
                              height: '48px',
                              backgroundColor: 'rgba(6, 132, 245, 0.2)',
                              border: '2px solid #0684F5'
                            }}
                          >
                            {meeting.avatar ? (
                              <img src={meeting.avatar} alt={meeting.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            ) : (
                              <Users size={24} style={{ color: '#0684F5' }} />
                            )}
                          </div>

                          <div className="networking-hub__meeting-details">
                            <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#FFFFFF', marginBottom: '4px' }}>
                              {meeting.name}
                            </h3>
                            <div className="flex items-center gap-3">
                              <span
                                className="px-2 py-1 rounded"
                                style={{
                                  backgroundColor:
                                    meeting.status === 'confirmed' ? 'rgba(16, 185, 129, 0.2)' :
                                    meeting.status === 'pending' ? 'rgba(245, 158, 11, 0.2)' :
                                    'rgba(239, 68, 68, 0.2)',
                                  color:
                                    meeting.status === 'confirmed' ? '#10B981' :
                                    meeting.status === 'pending' ? '#F59E0B' :
                                    '#EF4444',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  textTransform: 'capitalize'
                                }}
                              >
                                {getMeetingStatusLabel(meeting.status)}
                              </span>
                              <div className="flex items-center gap-1.5" style={{ color: '#94A3B8', fontSize: '13px' }}>
                                {meeting.type === 'video' ? (
                                  <><Video size={14} /> {t('networking.meetings.videoCall')}</>
                                ) : (
                                  <><MapPin size={14} /> {meeting.location}</>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-2" style={meeting.onlineExperienceEnabled ? {flexWrap:'wrap'} : undefined}>
                          {/* QR Code Button - Only for confirmed meetings */}
                        {meeting.status === 'confirmed' && meeting.qrCodeUrl && !(meeting.onlineExperienceEnabled && meeting.meetingFormat === 'video') && (
                          <button
                            onClick={() => setQrModalMeeting(meeting)}
                            className="px-4 py-2 rounded-lg transition-colors flex items-center gap-2"
                            style={{
                              backgroundColor: 'rgba(255, 255, 255, 0.1)',
                              color: '#FFFFFF',
                              fontSize: '13px',
                              fontWeight: 600,
                              border: '1px solid rgba(255, 255, 255, 0.2)'
                            }}
                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.15)'}
                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.1)'}
                          >
                            <QrCode size={14} />
                            {t('networking.ticket.qr')}</button>
                        )}

                        {meeting.onlineExperienceEnabled && meetingIsOnline(meeting.meetingFormat) && <OnlineMeetingJoin meeting={meeting} onJoin={()=>handleJoinCall(meeting)}/>}
                        {!meeting.onlineExperienceEnabled && meeting.type === 'video' && meeting.status === 'confirmed' && (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px' }}>
                              <button
                                onClick={() => handleJoinCall(meeting)}
                                className="px-4 py-2 rounded-lg transition-colors flex items-center gap-2"
                                style={{
                                  backgroundColor: '#0684F5',
                                  color: '#FFFFFF',
                                  fontSize: '13px',
                                  fontWeight: 600
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#0570D6'}
                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#0684F5'}
                              >
                                <Video size={14} />
                                {t('networking.actions.joinCall')}
                              </button>
                              {meeting.meetingUrl?.includes('meet.jit.si') && (
                                <span style={{ fontSize: '10px', color: '#F59E0B', lineHeight: 1.3 }}>
                                  {t('networking.meetings.jitsiHint')}</span>
                              )}
                            </div>
                          )}
                          {meeting.status === 'pending' && meeting.organizerId !== user?.id && meeting.startAt && (
                            <>
                              <button
                                onClick={() => handleConfirmMeeting(meeting.id, meeting.profileId)}
                                className="px-4 py-2 rounded-lg transition-colors"
                                style={{
                                  backgroundColor: '#0684F5',
                                  color: '#FFFFFF',
                                  fontSize: '13px',
                                  fontWeight: 600
                                }}
                                onMouseEnter={(e) => {
                                  e.currentTarget.style.backgroundColor = '#0570D6';
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.style.backgroundColor = '#0684F5';
                                }}
                              >
                                {t('networking.actions.confirm')}
                              </button>
                              <button
                                onClick={() => handleDeclineMeeting(meeting.id, meeting.profileId)}
                                className="px-4 py-2 rounded-lg transition-colors"
                                style={{
                                  backgroundColor: 'transparent',
                                  color: '#94A3B8',
                                  fontSize: '13px',
                                  fontWeight: 500,
                                  border: '1px solid rgba(255,255,255,0.2)'
                                }}
                                onMouseEnter={(e) => {
                                  e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.1)';
                                  e.currentTarget.style.color = '#EF4444';
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.style.backgroundColor = 'transparent';
                                  e.currentTarget.style.color = '#94A3B8';
                                }}
                              >
                                {t('networking.actions.decline')}
                              </button>
                            </>
                          )}

                          {(meeting.status === 'pending' || meeting.status === 'confirmed') && (meeting.organizerId === user?.id || !meeting.startAt) && (
                            <button
                              onClick={() => handleScheduleMeeting(meeting.profileId, meeting.eventId, meeting)}
                              className="px-4 py-2 rounded-lg transition-colors flex items-center gap-2"
                              style={{
                                backgroundColor: !meeting.startAt ? '#0684F5' : 'rgba(6, 132, 245, 0.1)',
                                color: !meeting.startAt ? '#FFFFFF' : '#0684F5',
                                fontSize: '13px',
                                fontWeight: 600,
                                border: !meeting.startAt ? 'none' : '1px solid rgba(6, 132, 245, 0.2)'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = !meeting.startAt ? '#0570D6' : 'rgba(6, 132, 245, 0.2)';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor = !meeting.startAt ? '#0684F5' : 'rgba(6, 132, 245, 0.1)';
                              }}
                            >
                              <Calendar size={14} />
                              {!meeting.startAt ? t('networking.actions.scheduleMeeting', { defaultValue: 'Schedule Meeting' }) : t('networking.actions.reschedule', { defaultValue: 'Reschedule' })}
                            </button>
                          )}

                          {(meeting.status === 'confirmed' || (meeting.status === 'pending' && meeting.organizerId === user?.id)) && (
                            <button
                              onClick={() => handleCancelMeeting(meeting.id, meeting.profileId)}
                              disabled={cancellingMeetingId !== null}
                              aria-busy={cancellingMeetingId === meeting.id}
                              className="px-4 py-2 rounded-lg transition-colors"
                              style={{
                                backgroundColor: 'transparent',
                                color: '#94A3B8',
                                fontSize: '13px',
                                fontWeight: 500,
                                border: '1px solid rgba(255,255,255,0.2)'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.1)';
                                e.currentTarget.style.color = '#EF4444';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor = 'transparent';
                                e.currentTarget.style.color = '#94A3B8';
                              }}
                            >
                              {t('networking.actions.cancel')}
                            </button>
                          )}
                          {!guest && (
                            <button
                              onClick={() => handleViewProfile(meeting)}
                              disabled={!meeting.profileId && !(meeting.eventId && (meeting.isCurrentUserA ? meeting.attendeeBId : meeting.attendeeAId))}
                              className="px-4 py-2 rounded-lg transition-colors"
                              style={{
                                backgroundColor: 'transparent',
                                color: '#94A3B8',
                                fontSize: '13px',
                                fontWeight: 500,
                                border: '1px solid rgba(255,255,255,0.2)'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.05)';
                                e.currentTarget.style.color = '#FFFFFF';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor = 'transparent';
                                e.currentTarget.style.color = '#94A3B8';
                              }}
                            >
                              {t('networking.actions.viewProfile')}
                            </button>
                          )}
                        </div>
                      </div>

                      <p style={{ fontSize: '13px', color: '#94A3B8' }}>
                        {t('networking.labels.event', { event: meeting.event })}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <div
                  className="text-center py-16 rounded-xl"
                  style={{ backgroundColor: 'rgba(255,255,255,0.02)', border: '1px dashed rgba(255,255,255,0.1)' }}
                >
                  <Calendar size={48} style={{ color: '#94A3B8', margin: '0 auto 16px', opacity: 0.5 }} />
                  <p style={{ fontSize: '16px', color: '#FFFFFF', fontWeight: 600 }}>
                    {t('networking.meetings.noMeetings')}
                  </p>
                  <p style={{ fontSize: '14px', color: '#94A3B8', marginTop: '4px' }}>
                    {t('networking.meetings.noMeetingsSubtitle')}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'matches' && (
          <section className="networking-people" aria-label={t('networking.tabs.matches')}>
            <div className="networking-people-header"><div><h2>{t('networking.tabs.matches')}</h2><p>{t('networking.matches.subtitle')}</p></div>
              <span className="networking-match-count">{matches.filter(match => match.status !== 'dismissed').length} {t('networking.tabs.matches')}</span>
            </div>
            <div className="networking-people-grid networking-hub__matches-grid">
              {matches.filter(match => match.status !== 'dismissed').map(match => {
                const meeting = meetingByProfileId.get(match.profileId);
                const scheduled = meeting?.startAt;
                return <ParticipantCard key={match.id || match.profileId} className="networking-match-card"
                  businesses={participantBusinesses.data?.get(match.profileId)} investor={eventInvestors.data?.some(i=>i.profile_id===match.profileId)}
                  name={match.name} avatar={match.avatar} title={match.title} company={match.company} tags={match.tags} score={match.score} reason={match.reason}
                  onView={() => navigate(match.eventId ? `/event/${match.eventId}/profile/${match.profileId}?from=my-networking` : `/profile/${match.profileId}`)}
                  bookLabel={scheduled ? t('networkingExperience.viewMeeting') : t('networking.people.requestMeeting')}
                  onBook={() => {
                    if (scheduled) setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('tab', 'schedule'); next.set('meetingId', meeting.id); return next; });
                    else handleScheduleMeeting(match.profileId, match.eventId, meeting, match.name, match.avatar);
                  }} />;
              })}
            </div>
            {!matches.some(match => match.status !== 'dismissed') && <p className="networking-people-state">{t('networking.matches.noMatches')}</p>}
          </section>
        )}

        {activeTab === 'requests' && (
          <div className="space-y-8">
            <div>
              <h2 style={{ fontSize: '18px', fontWeight: 600, color: '#FFFFFF', marginBottom: '16px' }}>
                {t('networking.requests.receivedTitle', { count: visibleReceivedRequests.length })}
              </h2>
              <div className="space-y-3">
                {visibleReceivedRequests.map((request) => (
                  <div key={request.id} className="rounded-xl p-5" style={{ backgroundColor: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}>
                    <div className="flex items-start gap-4">
                      <div className="rounded-full flex items-center justify-center flex-shrink-0 overflow-hidden" style={{ width: '56px', height: '56px', backgroundColor: 'rgba(6, 132, 245, 0.2)', border: '2px solid #0684F5' }}>
                        {request.avatar ? <img src={request.avatar} alt={request.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Users size={24} style={{ color: '#0684F5' }} />}
                      </div>
                      <div className="flex-1">
                        <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#FFFFFF' }}>{request.name}</h3>
                        <p style={{ fontSize: '13px', color: '#94A3B8' }}>{t('networking.labels.roleAtCompany', { role: request.title, company: request.company })}</p>
                        <p style={{ fontSize: '13px', color: '#94A3B8', marginTop: '8px', fontStyle: 'italic' }}>"{request.message}"</p>
                        <div className="mt-4 flex gap-3">
                          <button onClick={() => handleAcceptRequest(request.id)} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold">{t('networking.actions.accept')}</button>
                          <button onClick={() => handleDeclineRequest(request.id)} className="px-4 py-2 rounded-lg border border-white/20 text-gray-400 text-sm">{t('networking.actions.decline')}</button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
                {visibleReceivedRequests.length === 0 && <p style={{ color: '#94A3B8', textAlign: 'center' }}>{t('networking.requests.noPending')}</p>}
              </div>
            </div>
          </div>
        )}


      </div>

      {isMeetingModalOpen && meetingTarget && (
        <BookMeetingModal
          isOpen={isMeetingModalOpen}
          onClose={() => {
            setIsMeetingModalOpen(false);
            loadNetworkingData();
          }}
          currentUser={{
            id: user?.id || '',
            full_name: currentUserName,
            email: user?.email || ''
          }}
          recipient={{
            id: meetingTarget.id,
            name: meetingTarget.name, avatar: meetingTarget.avatar
          }}
          existingMeeting={activeMeeting}
          eventId={activeMeetingEventId}
        />
      )}

      {qrModalMeeting && user?.id && <MeetingPassModal onJoin={()=>handleJoinCall(qrModalMeeting)} meeting={qrModalMeeting} profileId={user.id}
        holderName={currentUserName} onClose={() => setQrModalMeeting(null)} />}

      {/* Guest in-surface messaging overlay. Guests cannot reach the global
          /messages route, so the full messaging center (event-scoped to the
          guest's own connections) is embedded here, focused on the just-created
          thread. Members are unaffected — this branch only renders for guests. */}
      {guest && guestMessageThreadId && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center"
          style={{
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(4px)'
          }}
          onClick={() => setGuestMessageThreadId(null)}
        >
          <div
            className="relative rounded-2xl overflow-hidden"
            style={{
              width: 'min(1100px, 95vw)',
              height: 'min(720px, 90vh)',
              backgroundColor: '#0B2641',
              border: '1px solid rgba(255,255,255,0.12)',
              boxShadow: '0px 20px 60px rgba(0,0,0,0.6)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setGuestMessageThreadId(null)}
              aria-label={t('common.close', { defaultValue: 'Close' })}
              className="absolute top-3 right-3 z-[110] flex items-center justify-center rounded-full transition-colors"
              style={{
                width: '36px',
                height: '36px',
                backgroundColor: 'rgba(255,255,255,0.1)',
                color: '#FFFFFF'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.2)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.1)')}
            >
              <X size={20} />
            </button>
            {/* Force the embedded messaging center to fill the modal rather
                than the viewport. UserMessagesCenter's root uses an inline
                height:100vh / paddingTop:90px tuned for its full-page route;
                we override both here without touching that component. */}
            <div className="guest-messages-embed w-full h-full overflow-hidden">
              <UserMessagesCenter initialThreadId={guestMessageThreadId} />
            </div>
            <style>{`
              .guest-messages-embed > .messages-center {
                height: 100% !important;
                padding-top: 0 !important;
                max-width: none !important;
              }
            `}</style>
          </div>
        </div>
      )}

      <style>{`
        .networking-hub { font-family: 'Inter', sans-serif; }
        .tab-label { transition: all 0.2s; }
        @media (max-width: 768px) {
          .tab-label { display: none; }
        }
      `}</style>
    </div>
  );
}
