#if !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "neuralguard_agent.h"
#include "qnx_platform.h"

#include <stdio.h>
#include <string.h>
#include <sys/utsname.h>
#include <time.h>

void ng_platform_sample_health(ng_platform_health_t *out) {
    if (!out) return;
    memset(out, 0, sizeof(*out));

    /*
     * System-wide CPU %, agent RSS, and /proc process counts require QNX SDP 8.0
     * header verification (<sys/procfs.h>, DCMD_PROC_INFO, syspage). Report as
     * unavailable until verified on QNX 8.0.
     */
    out->cpu_percent.available = false;
    out->agent_rss_bytes.available = false;
    out->process_count.available = false;

    struct utsname u;
    if (uname(&u) == 0) {
        snprintf(out->os_name, sizeof(out->os_name), "%s", u.sysname);
        snprintf(out->arch_name, sizeof(out->arch_name), "%s", u.machine);
#if defined(__QNX__)
        snprintf(out->qnx_version, sizeof(out->qnx_version), "%s", u.release);
#else
        snprintf(out->qnx_version, sizeof(out->qnx_version), "unavailable");
#endif
    } else {
        snprintf(out->os_name, sizeof(out->os_name), "unavailable");
        snprintf(out->arch_name, sizeof(out->arch_name), "unavailable");
        snprintf(out->qnx_version, sizeof(out->qnx_version), "unavailable");
    }
}

void ng_platform_sleep_until_ns(uint64_t target_monotonic_ns) {
#if defined(__QNX__) || defined(__linux__)
    struct timespec ts;
    ts.tv_sec = (time_t)(target_monotonic_ns / 1000000000ULL);
    ts.tv_nsec = (long)(target_monotonic_ns % 1000000000ULL);
    (void)clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL);
#else
    uint64_t now = ng_monotonic_now_ns();
    if (target_monotonic_ns > now) {
        uint64_t diff = target_monotonic_ns - now;
        struct timespec req;
        req.tv_sec = (time_t)(diff / 1000000000ULL);
        req.tv_nsec = (long)(diff % 1000000000ULL);
        (void)nanosleep(&req, NULL);
    }
#endif
}
