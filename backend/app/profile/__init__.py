"""The career profile (spec 083): the field catalog, the one answer store,
search, the legacy adapters and the import.

Every profile read and write goes through this package. Routers and services
call ``app.profile.read`` / ``write`` / ``search``; only this package imports
``app.profile.models``. Kept import-light on purpose: ``app.models`` imports
``app.profile.models`` while it is still loading, so this file must not pull
in the service modules (import them by their module path).
"""
