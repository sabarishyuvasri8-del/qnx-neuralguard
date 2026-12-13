#if !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "neuralguard_agent.h"

#include <arpa/inet.h>
#include <errno.h>
#include <netdb.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

void ng_exporter_init(
    ng_telemetry_exporter_t *exp,
    const char *host,
    uint16_t port,
    const char *source_id,
    const char *auth_token
) {
    if (!exp) return;
    memset(exp, 0, sizeof(*exp));
    exp->sock_fd = -1;
    exp->port = port;
    exp->send_timeout_ms = 1000;
    if (host) snprintf(exp->host, sizeof(exp->host), "%s", host);
    if (source_id) snprintf(exp->source_id, sizeof(exp->source_id), "%s", source_id);
    if (auth_token) snprintf(exp->auth_token, sizeof(exp->auth_token), "%s", auth_token);
}

bool ng_exporter_connect(ng_telemetry_exporter_t *exp) {
    if (!exp || exp->host[0] == '\0' || exp->port == 0) return false;
    if (exp->sock_fd >= 0) return true;

    struct addrinfo hints;
    struct addrinfo *res = NULL;
    memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;

    char port_str[16];
    snprintf(port_str, sizeof(port_str), "%u", (unsigned)exp->port);

    if (getaddrinfo(exp->host, port_str, &hints, &res) != 0 || !res) {
        return false;
    }

    int fd = -1;
    for (struct addrinfo *p = res; p != NULL; p = p->ai_next) {
        fd = socket(p->ai_family, p->ai_socktype, p->ai_protocol);
        if (fd < 0) continue;

        struct timeval tv;
        tv.tv_sec = (long)(exp->send_timeout_ms / 1000U);
        tv.tv_usec = (long)((exp->send_timeout_ms % 1000U) * 1000U);
        (void)setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
#if defined(SO_NOSIGPIPE)
        int one = 1;
        (void)setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
#endif
        if (connect(fd, p->ai_addr, p->ai_addrlen) == 0) {
            break;
        }
        close(fd);
        fd = -1;
    }
    freeaddrinfo(res);

    if (fd < 0) return false;
    exp->sock_fd = fd;
    return true;
}

void ng_exporter_disconnect(ng_telemetry_exporter_t *exp) {
    if (!exp) return;
    if (exp->sock_fd >= 0) {
        close(exp->sock_fd);
        exp->sock_fd = -1;
    }
}

static bool send_all(int fd, const char *buf, size_t len) {
    size_t sent_total = 0;
    int flags = 0;
#if defined(MSG_NOSIGNAL)
    flags |= MSG_NOSIGNAL;
#endif
    while (sent_total < len) {
        ssize_t n = send(fd, buf + sent_total, len - sent_total, flags);
        if (n < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (n == 0) return false;
        sent_total += (size_t)n;
    }
    return true;
}

size_t ng_exporter_flush(ng_telemetry_exporter_t *exp, ng_event_recorder_t *rec) {
    if (!exp || !rec) return 0;
    if (exp->sock_fd < 0 && !ng_exporter_connect(exp)) {
        return 0;
    }

    char line[NG_MAX_FRAME_BYTES];
    size_t flushed = 0;
    while (ng_recorder_pop(rec, line, sizeof(line))) {
        if (!send_all(exp->sock_fd, line, strlen(line))) {
            exp->send_errors++;
            ng_exporter_disconnect(exp);
            /* Re-queue unsent frame if space remains. */
            (void)ng_recorder_push(rec, line);
            break;
        }
        exp->frames_sent++;
        flushed++;
    }
    return flushed;
}
