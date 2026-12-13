#ifndef NEURALGUARD_QNX_PLATFORM_H
#define NEURALGUARD_QNX_PLATFORM_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Explicit QNX 8.0 platform boundary.
 *
 * Per Milestone 4 rules: QNX-specific /proc devctl() structs, ClockCycles(),
 * and SYSPAGE_ENTRY(qtime) probes are NOT implemented speculatively prior to
 * inspecting actual $QNX_TARGET/usr/include/ headers in SDP 8.0.
 *
 * Unsupported or unverified metrics report `available = false` so callers emit
 * JSON `null` rather than synthetic placeholder values.
 */

typedef struct {
    bool available;
    double value;
} ng_optional_double_t;

typedef struct {
    bool available;
    int64_t value;
} ng_optional_i64_t;

typedef struct {
    ng_optional_double_t cpu_percent;
    ng_optional_i64_t agent_rss_bytes;
    ng_optional_i64_t process_count;
    char os_name[64];
    char arch_name[32];
    char qnx_version[32]; /* "unavailable" unless verified on QNX */
} ng_platform_health_t;

void ng_platform_sample_health(ng_platform_health_t *out);
void ng_platform_sleep_until_ns(uint64_t target_monotonic_ns);

#ifdef __cplusplus
}
#endif

#endif /* NEURALGUARD_QNX_PLATFORM_H */
