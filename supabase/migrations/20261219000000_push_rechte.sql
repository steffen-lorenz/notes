-- Die Edge Function "notify" liest Mitglieder, Profile und Push-Abos mit dem
-- Service-Role-Schlüssel. Ohne diese Rechte fand sie nie ein Gerät ("permission denied").
grant select on public.workspace_members to service_role;
grant select on public.profiles to service_role;
grant select, delete on public.push_subscriptions to service_role;
