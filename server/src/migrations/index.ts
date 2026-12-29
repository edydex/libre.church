import * as calendarMcp from './20261005_120000_calendar_mcp'
import * as eventRegistrations from './20261117_180000_event_registrations'
import * as peopleHouseholds from './20261119_120000_people_households';
import * as servingTeams from './20261120_120000_serving_teams';
import * as calendarOverhaul from './20261121_120000_calendar_overhaul';
import * as calendarMonthlyLeaders from './20261130_120000_calendar_monthly_leaders';
import * as homeGroups from './20261130_130000_home_groups';
import * as eventAddresses from './20261201_120000_event_addresses';
import * as zeffyPayments from './20261202_120000_zeffy_payments';
import * as eventShowWithEvents from './20261203_120000_event_show_with_events';
import * as eventFiles from './20261204_120000_event_files';
import * as eventSeparateDates from './20261205_120000_event_separate_dates';
import * as servingTeamsOnEvents from './20261206_120000_serving_teams_on_events';
import * as songMembersVisibility from './20261207_120000_song_members_visibility';
import * as peoplePhotos from './20261208_120000_people_photos';
import * as churchPermissions from './20261209_120000_church_permissions';
import * as sermonPreachers from './20261210_120000_sermon_preachers';
import * as stripePayments from './20261211_120000_stripe_payments';
import * as registrationPeople from './20261212_120000_registration_people';
import * as eventCoverImage from './20261213_120000_event_cover_image';
import * as eventCoverPreset from './20261214_120000_event_cover_preset';
import * as eventOrganizers from './20261215_120000_event_organizers';
import * as songCategories from './20261216_120000_song_categories';
import * as serviceSharing from './20261217_120000_service_sharing';
import * as presentationMedia from './20261218_120000_presentation_media';
import * as eventTeams from './20261227_120000_event_teams';
import * as eventTools from './20261228_120000_event_tools';
import * as eventStays from './20261229_120000_event_stays';
import * as workspaceActivity from './20261002_010000_workspace_activity'
import * as retireSongMemberSharing from './20261002_000000_retire_song_member_sharing'
import * as peopleLanguage from './20261001_220000_people_language';
import * as serviceSaveHistory from './20261001_230000_service_save_history'
import * as songProjectionStyle from './20260922_140000_song_projection_style'
import * as serviceSlidesBooks from './20260921_230000_service_slides_member_books'
import * as songDefaultLanguage from './20260921_190000_song_default_language'
import * as migration_bibles from './20260921_040000_private_bible_translations'
import * as migration_workflows from './20260915_080000_calendar_song_tags_sermon_slides'
import * as migration_songbook from './20260914_220000_songbook_publication';
import * as migration_20260914_170000_recording_manager_actors from './20260914_170000_recording_manager_actors';
import * as migration_20260913_140000_service_translation_plans from './20260913_140000_service_translation_plans';
import * as migration_20260913_010000_live_service_settings from './20260913_010000_live_service_settings';
import * as migration_20260711_075027_initial_schema from './20260711_075027_initial_schema';
import * as migration_20260722_175750_community_admin_invitations from './20260722_175750_community_admin_invitations';
import * as migration_20260724_044857_song_admin_bilingual_rights from './20260724_044857_song_admin_bilingual_rights';
import * as migration_20260724_050638_invitation_email_delivery from './20260724_050638_invitation_email_delivery';
import * as migration_20260724_235000_song_community_translation from './20260724_235000_song_community_translation';
import * as migration_20260725_160000_syncshow_song_library from './20260725_160000_syncshow_song_library';
import * as migration_20260728_234856_syncshow_sermon_roundtrip from './20260728_234856_syncshow_sermon_roundtrip';
import * as migration_20260729_002359_syncshow_sermon_publications from './20260729_002359_syncshow_sermon_publications';
import * as migration_20260729_005039_service_plans from './20260729_005039_service_plans';
import * as migration_20260729_005827_sermon_passage_index from './20260729_005827_sermon_passage_index';
import * as migration_20260729_010500_syncshow_song_public_links from './20260729_010500_syncshow_song_public_links';
import * as migration_20260729_045710_syncshow_sermon_change_sources from './20260729_045710_syncshow_sermon_change_sources';
import * as migration_20260729_130000_service_plan_sermon_readings from './20260729_130000_service_plan_sermon_readings';
import * as migration_20260729_220000_canonical_sermon_preached_date_projection from './20260729_220000_canonical_sermon_preached_date_projection';
import * as migration_20260730_120000_song_member_sharing from './20260730_120000_song_member_sharing';
import * as migration_20260730_230000_sermon_media_staging from './20260730_230000_sermon_media_staging';
import * as migration_20260813_120000_service_documents from './20260813_120000_service_documents';
import * as migration_20260902_053500_service_document_lock_relations from './20260902_053500_service_document_lock_relations';
import * as migration_20260903_200000_community_accounts_sync from './20260903_200000_community_accounts_sync';

export const migrations = [

  {
    up: migration_20260711_075027_initial_schema.up,
    down: migration_20260711_075027_initial_schema.down,
    name: '20260711_075027_initial_schema',
  },
  {
    up: migration_20260722_175750_community_admin_invitations.up,
    down: migration_20260722_175750_community_admin_invitations.down,
    name: '20260722_175750_community_admin_invitations',
  },
  {
    up: migration_20260724_044857_song_admin_bilingual_rights.up,
    down: migration_20260724_044857_song_admin_bilingual_rights.down,
    name: '20260724_044857_song_admin_bilingual_rights',
  },
  {
    up: migration_20260724_050638_invitation_email_delivery.up,
    down: migration_20260724_050638_invitation_email_delivery.down,
    name: '20260724_050638_invitation_email_delivery',
  },
  {
    up: migration_20260724_235000_song_community_translation.up,
    down: migration_20260724_235000_song_community_translation.down,
    name: '20260724_235000_song_community_translation',
  },
  {
    up: migration_20260725_160000_syncshow_song_library.up,
    down: migration_20260725_160000_syncshow_song_library.down,
    name: '20260725_160000_syncshow_song_library',
  },
  {
    up: migration_20260728_234856_syncshow_sermon_roundtrip.up,
    down: migration_20260728_234856_syncshow_sermon_roundtrip.down,
    name: '20260728_234856_syncshow_sermon_roundtrip',
  },
  {
    up: migration_20260729_002359_syncshow_sermon_publications.up,
    down: migration_20260729_002359_syncshow_sermon_publications.down,
    name: '20260729_002359_syncshow_sermon_publications',
  },
  {
    up: migration_20260729_005039_service_plans.up,
    down: migration_20260729_005039_service_plans.down,
    name: '20260729_005039_service_plans',
  },
  {
    up: migration_20260729_005827_sermon_passage_index.up,
    down: migration_20260729_005827_sermon_passage_index.down,
    name: '20260729_005827_sermon_passage_index',
  },
  {
    up: migration_20260729_010500_syncshow_song_public_links.up,
    down: migration_20260729_010500_syncshow_song_public_links.down,
    name: '20260729_010500_syncshow_song_public_links',
  },
  {
    up: migration_20260729_045710_syncshow_sermon_change_sources.up,
    down: migration_20260729_045710_syncshow_sermon_change_sources.down,
    name: '20260729_045710_syncshow_sermon_change_sources'
  },
  {
    up: migration_20260729_130000_service_plan_sermon_readings.up,
    down: migration_20260729_130000_service_plan_sermon_readings.down,
    name: '20260729_130000_service_plan_sermon_readings',
  },
  {
    up: migration_20260729_220000_canonical_sermon_preached_date_projection.up,
    down: migration_20260729_220000_canonical_sermon_preached_date_projection.down,
    name: '20260729_220000_canonical_sermon_preached_date_projection',
  },
  {
    up: migration_20260730_120000_song_member_sharing.up,
    down: migration_20260730_120000_song_member_sharing.down,
    name: '20260730_120000_song_member_sharing',
  },
  {
    up: migration_20260730_230000_sermon_media_staging.up,
    down: migration_20260730_230000_sermon_media_staging.down,
    name: '20260730_230000_sermon_media_staging',
  },
  {
    up: migration_20260813_120000_service_documents.up,
    down: migration_20260813_120000_service_documents.down,
    name: '20260813_120000_service_documents',
  },
  {
    up: migration_20260902_053500_service_document_lock_relations.up,
    down: migration_20260902_053500_service_document_lock_relations.down,
    name: '20260902_053500_service_document_lock_relations',
  },
  {
    up: migration_20260903_200000_community_accounts_sync.up,
    down: migration_20260903_200000_community_accounts_sync.down,
    name: '20260903_200000_community_accounts_sync',
  },
  {
    up: migration_20260913_010000_live_service_settings.up,
    down: migration_20260913_010000_live_service_settings.down,
    name: '20260913_010000_live_service_settings',
  },
  {
    up: migration_20260913_140000_service_translation_plans.up,
    down: migration_20260913_140000_service_translation_plans.down,
    name: '20260913_140000_service_translation_plans',
  },
  {
    up: migration_20260914_170000_recording_manager_actors.up,
    down: migration_20260914_170000_recording_manager_actors.down,
    name: '20260914_170000_recording_manager_actors',
  },
  { up: migration_songbook.up, down: migration_songbook.down, name: '20260914_220000_songbook_publication' },
  { up: migration_workflows.up, down: migration_workflows.down, name: '20260915_080000_calendar_song_tags_sermon_slides' },
  { up: migration_bibles.up, down: migration_bibles.down, name: '20260921_040000_private_bible_translations' },
  { up: songDefaultLanguage.up, down: songDefaultLanguage.down, name: '20260921_190000_song_default_language' },
  {up:serviceSlidesBooks.up,down:serviceSlidesBooks.down,name:'20260921_230000_service_slides_member_books'},
  {up:songProjectionStyle.up,down:songProjectionStyle.down,name:'20260922_140000_song_projection_style'},
  { up: peopleLanguage.up, down: peopleLanguage.down, name: '20261001_220000_people_language' },
  {up:serviceSaveHistory.up,down:serviceSaveHistory.down,name:'20261001_230000_service_save_history'},
  {up:retireSongMemberSharing.up,down:retireSongMemberSharing.down,name:'20261002_000000_retire_song_member_sharing'},
  {up:workspaceActivity.up,down:workspaceActivity.down,name:'20261002_010000_workspace_activity'},
  { name: '20261005_120000_calendar_mcp', up: calendarMcp.up, down: calendarMcp.down },
  { name: '20261117_180000_event_registrations', up: eventRegistrations.up, down: eventRegistrations.down },
  { name: '20261119_120000_people_households', up: peopleHouseholds.up, down: peopleHouseholds.down },
  { name: '20261120_120000_serving_teams', up: servingTeams.up, down: servingTeams.down },
  { name: '20261121_120000_calendar_overhaul', up: calendarOverhaul.up, down: calendarOverhaul.down },
  { name: '20261130_120000_calendar_monthly_leaders', up: calendarMonthlyLeaders.up, down: calendarMonthlyLeaders.down },
  { name: '20261130_130000_home_groups', up: homeGroups.up, down: homeGroups.down },
  { name: '20261201_120000_event_addresses', up: eventAddresses.up, down: eventAddresses.down },
  { name: '20261202_120000_zeffy_payments', up: zeffyPayments.up, down: zeffyPayments.down },
  { name: '20261203_120000_event_show_with_events', up: eventShowWithEvents.up, down: eventShowWithEvents.down },
  { name: '20261204_120000_event_files', up: eventFiles.up, down: eventFiles.down },
  { name: '20261205_120000_event_separate_dates', up: eventSeparateDates.up, down: eventSeparateDates.down },
  { name: '20261206_120000_serving_teams_on_events', up: servingTeamsOnEvents.up, down: servingTeamsOnEvents.down },
  { name: '20261207_120000_song_members_visibility', up: songMembersVisibility.up, down: songMembersVisibility.down },
  { name: '20261208_120000_people_photos', up: peoplePhotos.up, down: peoplePhotos.down },
  { name: '20261209_120000_church_permissions', up: churchPermissions.up, down: churchPermissions.down },
  { name: '20261210_120000_sermon_preachers', up: sermonPreachers.up, down: sermonPreachers.down },
  { name: '20261211_120000_stripe_payments', up: stripePayments.up, down: stripePayments.down },
  { name: '20261212_120000_registration_people', up: registrationPeople.up, down: registrationPeople.down },
  { name: '20261213_120000_event_cover_image', up: eventCoverImage.up, down: eventCoverImage.down },
  { name: '20261214_120000_event_cover_preset', up: eventCoverPreset.up, down: eventCoverPreset.down },
  { name: '20261215_120000_event_organizers', up: eventOrganizers.up, down: eventOrganizers.down },
  { name: '20261216_120000_song_categories', up: songCategories.up, down: songCategories.down },
  { name: '20261217_120000_service_sharing', up: serviceSharing.up, down: serviceSharing.down },
  { name: '20261218_120000_presentation_media', up: presentationMedia.up, down: presentationMedia.down },
  { name: '20261227_120000_event_teams', up: eventTeams.up, down: eventTeams.down },
  { name: '20261228_120000_event_tools', up: eventTools.up, down: eventTools.down },
  { name: '20261229_120000_event_stays', up: eventStays.up, down: eventStays.down },
];
