package com.protecther.sheprotect;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Shared GPS and Network Location helper with strict coordinate and freshness validation.
 * Coordinates older than STALE_MAX_AGE_MS or invalid (0,0 / missing timestamp) are never
 * reported as GPS Locked.
 */
public class LocationHelper {
    private static final String TAG = "ProtectHerLoc";
    public static final long STALE_MAX_AGE_MS = 120_000L;

    public static final class LocationSnapshot {
        public final boolean available;
        public final double latitude;
        public final double longitude;
        public final String source;
        public final long timestampMs;
        public final long ageMs;
        public final float accuracyM;
        public final String reason;
        public final String mapLink;

        public LocationSnapshot(
            boolean available,
            double latitude,
            double longitude,
            String source,
            long timestampMs,
            long ageMs,
            float accuracyM,
            String reason
        ) {
            this.available = available;
            this.latitude = latitude;
            this.longitude = longitude;
            this.source = source != null ? source : "none";
            this.timestampMs = timestampMs;
            this.ageMs = ageMs;
            this.accuracyM = accuracyM;
            this.reason = reason != null ? reason : "";
            this.mapLink = available ? ("https://www.google.com/maps?q=" + latitude + "," + longitude) : "";
        }
    }

    public interface TrackingCallback {
        void onLocationUpdate(LocationSnapshot snapshot);
    }

    private static volatile Location cachedFreshLocation;
    private LocationListener activeTrackingListener;
    private LocationManager trackingManager;

    public static void recordFreshLocation(Location location) {
        if (isFresh(location, System.currentTimeMillis())) {
            cachedFreshLocation = location;
        }
    }

    public static boolean hasLocationPermission(Context context) {
        boolean fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        return fine || coarse;
    }

    public static boolean isLocationEnabled(Context context) {
        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return false;
        if (Build.VERSION.SDK_INT >= 28) {
            return lm.isLocationEnabled();
        }
        return isLegacyLocationEnabled(lm);
    }

    private static boolean isLegacyLocationEnabled(LocationManager lm) {
        return lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
            || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    public static LocationSnapshot getLastValidLocation(Context context) {
        if (!hasLocationPermission(context)) {
            return new LocationSnapshot(false, 0, 0, "permission_denied", 0, -1, 0, "Location permission denied");
        }
        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            return new LocationSnapshot(false, 0, 0, "unavailable", 0, -1, 0, "Location service unavailable");
        }

        long now = System.currentTimeMillis();
        Location best = isFresh(cachedFreshLocation, now) ? cachedFreshLocation : null;
        boolean sawStale = false;
        try {
            for (String provider : lm.getProviders(true)) {
                Location loc = lm.getLastKnownLocation(provider);
                if (loc != null) {
                    if (isFresh(loc, now)) {
                        if (best == null || loc.getTime() > best.getTime() + 15_000L ||
                            (Math.abs(loc.getTime() - best.getTime()) <= 15_000L && loc.getAccuracy() < best.getAccuracy())) {
                            best = loc;
                        }
                    } else if (hasValidCoordinates(loc)) {
                        sawStale = true;
                    }
                }
            }
        } catch (SecurityException ignored) {
        }

        if (best != null) {
            long age = Math.max(0L, now - best.getTime());
            return new LocationSnapshot(
                true,
                round6(best.getLatitude()),
                round6(best.getLongitude()),
                best.getProvider() != null ? best.getProvider() : "gps",
                best.getTime(),
                age,
                best.getAccuracy(),
                ""
            );
        }

        if (!isLocationEnabled(context)) {
            return new LocationSnapshot(false, 0, 0, "gps_disabled", 0, -1, 0, "GPS / Location services disabled");
        }
        if (sawStale) {
            return new LocationSnapshot(false, 0, 0, "stale", 0, -1, 0, "Last GPS fix is stale (>120s); awaiting fresh fix");
        }
        return new LocationSnapshot(false, 0, 0, "acquiring", 0, -1, 0, "Awaiting valid GPS fix");
    }

    public static String getDiagnosticsJson(Context context) {
        JSONObject obj = new JSONObject();
        try {
            boolean perm = hasLocationPermission(context);
            LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
            boolean gpsOn = lm != null && lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            boolean netOn = lm != null && lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            LocationSnapshot snap = getLastValidLocation(context);

            obj.put("hasPermission", perm);
            obj.put("gpsEnabled", gpsOn);
            obj.put("networkEnabled", netOn);
            obj.put("locationEnabled", gpsOn || netOn);
            obj.put("hasFreshFix", snap.available);
            obj.put("source", snap.source);
            obj.put("reason", snap.reason);
            if (snap.available) {
                obj.put("lat", snap.latitude);
                obj.put("lng", snap.longitude);
                obj.put("timestampMs", snap.timestampMs);
                obj.put("ageMs", snap.ageMs);
                obj.put("accuracyM", snap.accuracyM);
            }
        } catch (Exception ignored) {
        }
        return obj.toString();
    }

    @SuppressWarnings("deprecation")
    public static LocationSnapshot getBestLocationSync(Context context, long waitMs) {
        if (!hasLocationPermission(context)) {
            return new LocationSnapshot(false, 0, 0, "permission_denied", 0, -1, 0, "Location permission denied");
        }
        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null || !isLocationEnabled(context)) {
            return new LocationSnapshot(false, 0, 0, "gps_disabled", 0, -1, 0, "GPS / Location services disabled");
        }

        final Location[] fresh = new Location[1];
        final CountDownLatch latch = new CountDownLatch(1);
        Handler mainHandler = new Handler(Looper.getMainLooper());
        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                if (isFresh(location, System.currentTimeMillis())) {
                    cachedFreshLocation = location;
                    fresh[0] = location;
                    latch.countDown();
                    try {
                        lm.removeUpdates(this);
                    } catch (Exception ignored) {
                    }
                }
            }
            @Override @SuppressWarnings("deprecation") public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {}
        };

        mainHandler.post(() -> {
            try {
                if (Build.VERSION.SDK_INT >= 31 && lm.isProviderEnabled("fused")) {
                    lm.requestSingleUpdate("fused", listener, Looper.getMainLooper());
                }
                if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    lm.requestSingleUpdate(LocationManager.NETWORK_PROVIDER, listener, Looper.getMainLooper());
                }
                if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    lm.requestSingleUpdate(LocationManager.GPS_PROVIDER, listener, Looper.getMainLooper());
                }
            } catch (Exception e) {
                Log.w(TAG, "Fresh location update failed", e);
                latch.countDown();
            }
        });

        try {
            latch.await(waitMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
        }

        mainHandler.post(() -> {
            try {
                lm.removeUpdates(listener);
            } catch (Exception ignored) {
            }
        });

        if (fresh[0] != null) {
            Location l = fresh[0];
            long now = System.currentTimeMillis();
            return new LocationSnapshot(
                true,
                round6(l.getLatitude()),
                round6(l.getLongitude()),
                l.getProvider() != null ? l.getProvider() : "gps",
                l.getTime(),
                Math.max(0L, now - l.getTime()),
                l.getAccuracy(),
                ""
            );
        }
        return getLastValidLocation(context);
    }

    public synchronized void startActiveTracking(Context context, TrackingCallback callback) {
        stopActiveTracking();
        if (!hasLocationPermission(context)) return;
        trackingManager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (trackingManager == null) return;

        activeTrackingListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                long now = System.currentTimeMillis();
                if (!isFresh(location, now)) return;
                cachedFreshLocation = location;
                if (callback != null) {
                    callback.onLocationUpdate(new LocationSnapshot(
                        true,
                        round6(location.getLatitude()),
                        round6(location.getLongitude()),
                        location.getProvider() != null ? location.getProvider() : "gps",
                        location.getTime(),
                        Math.max(0L, now - location.getTime()),
                        location.getAccuracy(),
                        ""
                    ));
                }
            }
            @Override @SuppressWarnings("deprecation") public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {}
        };

        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (trackingManager != null && activeTrackingListener != null) {
                    if (Build.VERSION.SDK_INT >= 31 && trackingManager.isProviderEnabled("fused")) {
                        trackingManager.requestLocationUpdates("fused", 15_000L, 5f, activeTrackingListener, Looper.getMainLooper());
                    }
                    if (trackingManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        trackingManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 15_000L, 5f, activeTrackingListener, Looper.getMainLooper());
                    }
                    if (trackingManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        trackingManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 15_000L, 10f, activeTrackingListener, Looper.getMainLooper());
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed starting active tracking", e);
            }
        });
    }

    public synchronized void stopActiveTracking() {
        final LocationManager lm = trackingManager;
        final LocationListener listener = activeTrackingListener;
        trackingManager = null;
        activeTrackingListener = null;
        if (lm != null && listener != null) {
            new Handler(Looper.getMainLooper()).post(() -> {
                try {
                    lm.removeUpdates(listener);
                } catch (Exception ignored) {
                }
            });
        }
    }

    public static boolean hasValidCoordinates(Location loc) {
        if (loc == null) return false;
        double lat = loc.getLatitude();
        double lng = loc.getLongitude();
        if (!Double.isFinite(lat) || !Double.isFinite(lng)) return false;
        if (Math.abs(lat) > 90.0 || Math.abs(lng) > 180.0) return false;
        if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
        return true;
    }

    public static boolean isFresh(Location loc, long now) {
        if (!hasValidCoordinates(loc)) return false;
        long time = loc.getTime();
        if (time <= 0L) return false;
        long ageMs = now - time;
        if (ageMs < -60_000L || ageMs > STALE_MAX_AGE_MS) return false;
        long elapsedNanos = loc.getElapsedRealtimeNanos();
        if (elapsedNanos > 0L) {
            long monoAgeMs = (SystemClock.elapsedRealtimeNanos() - elapsedNanos) / 1_000_000L;
            if (monoAgeMs > STALE_MAX_AGE_MS) return false;
        }
        return true;
    }

    private static double round6(double val) {
        return Math.round(val * 1_000_000.0) / 1_000_000.0;
    }
}
