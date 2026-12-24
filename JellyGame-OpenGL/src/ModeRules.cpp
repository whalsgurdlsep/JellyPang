#include "ModeRules.h"

#include "GameRandom.h"

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <tuple>

namespace JellyCore {
using namespace StageTwo;
namespace {
const std::array<glm::ivec3, 12> palette{{
    {239, 68, 68}, {59, 130, 246}, {16, 185, 129}, {250, 204, 21}, {168, 85, 247}, {6, 182, 212},
    {249, 115, 22}, {236, 72, 153}, {132, 204, 22}, {99, 102, 241}, {251, 113, 133}, {20, 184, 166}
}};
constexpr std::array<float, 5> scales{2, 3.1f, 4.2f, 5.3f, 6.4f};

bool Near(glm::vec3 a, glm::vec3 b, float radius, float height)
{
    const auto d = a - b;
    return std::abs(d.y) <= height && d.x * d.x + d.z * d.z <= radius * radius;
}

glm::vec2 Horizontal(const PlayerState& p)
{
    return {p.position.x, p.position.z};
}

// Minimize the relative distance at one common time on the two movement segments.
glm::vec2 ClosestApproach(glm::vec2 previous, glm::vec2 current)
{
    const auto delta = current - previous;
    const float lengthSquared = glm::dot(delta, delta);
    if (lengthSquared <= 1e-8f) {
        return current;
    }
    return previous + delta * std::clamp(-glm::dot(previous, delta) / lengthSquared, 0.0f, 1.0f);
}

bool InEatRange(const PlayerState& a, const PlayerState& b, glm::vec2 approach)
{
    const float radius = std::max(2.6f, (a.status.modelScale + b.status.modelScale) * 0.58f);
    const float height = std::max(3.5f, std::max(a.status.modelScale, b.status.modelScale) * 1.15f);
    return std::abs(a.position.y - b.position.y) <= height && glm::dot(approach, approach) <= radius * radius;
}

float RoundHundredth(float value)
{
    return std::floor(value * 100.0f + 0.5f) / 100.0f;
}

std::string Fold(std::string name)
{
    for (auto& c : name) {
        if (c >= 'A' && c <= 'Z') {
            c = static_cast<char>(c + 'a' - 'A');
        }
    }
    return name;
}

void Shuffle(std::vector<int>& indices, std::mt19937& random)
{
    for (auto size = indices.size(); size > 1; --size) {
        std::swap(indices[size - 1], indices[GameRandom::Below(random, static_cast<std::uint32_t>(size))]);
    }
}
}

bool SupportedMode(const std::string& mode)
{
    return mode == "classic" || mode == "eat_battle" || mode == "survival" || mode == "color_paint";
}

SurvivalPattern Pattern(int cycle)
{
    constexpr std::array<SurvivalPattern, 5> patterns{{
        {5000, 1600, 6}, {3800, 1350, 8}, {2800, 1100, 10}, {2000, 900, 12}, {1400, 750, 14}
    }};
    return patterns.at(std::clamp(cycle / 2, 0, 4));
}

float BattleSpeed(float base, float scale)
{
    return base / (1.0f + 0.032f * (std::max(2.0f, scale) - 2.0f));
}

bool CanEatOnContact(const PlayerState& attacker, const PlayerState& victim, Counter nowMs)
{
    const auto& a = attacker.status;
    const auto& b = victim.status;
    return attacker.alive && victim.alive && attacker.id != victim.id && victim.shieldUntilMs <= nowMs &&
        (a.level > b.level || a.modelScale >= b.modelScale * 1.12f);
}

bool CanEat(const PlayerState& attacker, const PlayerState& victim, Counter nowMs)
{
    return CanEatOnContact(attacker, victim, nowMs) &&
        InEatRange(attacker, victim, Horizontal(attacker) - Horizontal(victim));
}

ModeRules::ModeRules(const MatchConfig& config, Notify notify)
    : config(config), emit(std::move(notify)), random(config.seed)
{
    if (!SupportedMode(config.mode)) {
        throw std::invalid_argument("Unknown game mode");
    }
}

void ModeRules::Start(Roster initial)
{
    if (initial.empty() || initialCount != 0) {
        throw std::logic_error("Invalid mode start");
    }
    for (auto& [id, state] : initial) {
        state.id = id;
        state.rosterIndex = order.size();
        if (id.empty() || !players.emplace(id, std::move(state)).second) {
            throw std::invalid_argument("Invalid roster");
        }
        order.push_back(id);
        auto& player = players.at(id);
        if (config.mode == "eat_battle") {
            player.shieldUntilMs = 3000;
        }
        ResetContact(player);
    }
    initialCount = players.size();
    spawn = players.at(order.front()).position;
    baseSpeed = players.at(order.front()).status.moveSpeed;
    if (config.mode == "survival") {
        StartSurvival();
    } else if (config.mode == "color_paint") {
        std::size_t index = 0;
        for (const auto& id : order) {
            auto& s = players.at(id).status;
            s.systemColor = s.judgedColor = s.renderedColor = palette[index++ % palette.size()];
            s.modelScale = 2;
            s.level = 1;
        }
    }
}

bool ModeRules::Active(const std::string& id) const
{
    const auto& p = players.at(id);
    return p.alive && !p.clearRank && p.status.outcome == Outcome::Playing;
}

void ModeRules::Leave(const std::string& id)
{
    players.erase(id);
    order.erase(std::remove(order.begin(), order.end(), id), order.end());
    contacts.erase(id);
    lastFall.erase(id);
    relocations.erase(id);
    for (auto it = owners.begin(); it != owners.end();) {
        if (it->second == id) {
            it = owners.erase(it);
        } else {
            ++it;
        }
    }
    if (config.mode == "survival") {
        CheckSurvivors();
    }
}

void ModeRules::ResetContact(const PlayerState& p)
{
    auto& contact = contacts[p.id];
    contact = {};
    contact.previous = Horizontal(p);
}

void ModeRules::Relocate(PlayerState& p, glm::vec3 position)
{
    p.position = relocations[p.id] = position;
    p.motion = MoveMode::Idle;
    // A respawn must never sweep across the map or inherit a previous knockback.
    ResetContact(p);
}

void ModeRules::Prepare(Counter tick)
{
    // The exported fixed step is a float slightly below 20 ms. Round absolute time once.
    now = static_cast<Counter>(std::llround(tick * config.fixedSeconds * 1000));
    relocations.clear();
    const bool survival = config.mode == "survival";
    const auto dt = static_cast<float>(config.fixedSeconds);
    for (auto& [id, contact] : contacts) {
        auto& motion = contact.motion;
        motion.stunned = now < contact.stunUntilMs;
        motion.hop = std::exchange(contact.hop, 0.0f);
        motion.offset = contact.velocity * dt;
        if (!motion.stunned && (survival || glm::length(contact.velocity) <= 0.12f)) {
            const auto length = glm::length(contact.separation);
            const auto limit = survival ? std::min(0.24f, 4.8f * dt) : std::min(0.28f, 5.5f * dt);
            motion.offset += length > limit ? contact.separation * (limit / length) : contact.separation;
        }
        contact.separation = {};
        if (glm::dot(contact.velocity, contact.velocity) > 0) {
            contact.velocity *= std::exp(-(survival ? 7.8f : 7.2f) * dt);
            if (glm::length(contact.velocity) <= 0.12f) {
                contact.velocity = {};
            }
        }
    }
    if (survival) {
        AdvanceTiles();
    } else if (config.mode == "eat_battle") {
        for (auto& [id, p] : players) {
            if (!p.alive && now >= p.respawnAtMs) {
                p.alive = true;
                p.respawnAtMs = 0;
                Relocate(p, spawn);
                emit(id, "Respawn", p.shieldUntilMs);
            }
            if (p.shieldUntilMs && now >= p.shieldUntilMs) {
                p.shieldUntilMs = 0;
                emit(id, "ShieldExpired", now);
            }
        }
    }
}

void ModeRules::Sync(const std::string& id, const PlayerState& state)
{
    auto& p = players.at(id);
    p.position = state.position;
    p.rotation = state.rotation;
    p.motion = state.motion;
    if (UsesAbsorption()) {
        p.status = state.status;
        p.steppingMilk = state.steppingMilk;
        p.scaleBlending = state.scaleBlending;
        p.goalReached = config.mode == "classic" && state.goalReached;
        if (config.mode == "eat_battle") {
            p.status.moveSpeed = BattleSpeed(baseSpeed, p.status.modelScale);
            // A web state report supplies the session score with a floor of 500 per kill.
            p.status.score = std::max(p.status.score, 500 * p.kills);
        }
    }
}

void ModeRules::Classic()
{
    for (const auto& id : order) {
        auto& p = players.at(id);
        if (!p.clearRank && p.status.outcome == Outcome::Success) {
            p.clearRank = ++cleared;
            emit(id, "PlayerCleared", p.clearRank);
        }
    }
    // A web room stays open until its deadline, even if everyone has cleared.
    // Keep the single-participant replay's original success boundary.
    if (initialCount == 1 && cleared) {
        reason = "cleared";
    }
}

void ModeRules::Eat(PlayerState& attacker, PlayerState& victim)
{
    ++attacker.kills;
    attacker.status.score = std::max(attacker.status.score + 500, attacker.kills * 500);
    ++victim.deaths;
    victim.alive = false;
    victim.respawnAtMs = now + 3000;
    victim.shieldUntilMs = now + 6500;
    victim.status.level = 1;
    victim.status.modelScale = 2;
    victim.status.moveSpeed = baseSpeed;
    victim.status.systemColor = victim.status.renderedColor = victim.status.judgedColor = glm::ivec3(255);
    victim.scaleBlending = false;
    victim.status.absorbedSinceGrowth = 0;
    ResetContact(victim);
    emit(attacker.id, "Kill", attacker.kills);
    emit(victim.id, "Eaten", victim.respawnAtMs);
}

void ModeRules::ResolveContacts()
{
    const bool battle = config.mode == "eat_battle";
    const bool survival = config.mode == "survival";
    // The web host resolves eating for the whole roster before testing any bumps.
    if (battle) {
        for (std::size_t i = 0; i < order.size(); ++i) {
            auto& a = players.at(order[i]);
            for (std::size_t j = i + 1; j < order.size() && a.alive; ++j) {
                auto& b = players.at(order[j]);
                const auto approach = ClosestApproach(contacts.at(a.id).previous - contacts.at(b.id).previous,
                    Horizontal(a) - Horizontal(b));
                if (!b.alive || !InEatRange(a, b, approach)) {
                    continue;
                }
                if (CanEatOnContact(a, b, now)) {
                    Eat(a, b);
                } else if (CanEatOnContact(b, a, now)) {
                    Eat(b, a);
                }
            }
        }
    }
    for (std::size_t i = 0; i < order.size(); ++i) {
        const auto& a = players.at(order[i]);
        if (!Active(a.id)) {
            continue;
        }
        for (std::size_t j = i + 1; j < order.size(); ++j) {
            const auto& b = players.at(order[j]);
            if (!Active(b.id) || (battle && (CanEatOnContact(a, b, now) || CanEatOnContact(b, a, now)))) {
                continue;
            }
            const float sa = std::max(1.5f, a.status.modelScale);
            const float sb = std::max(1.5f, b.status.modelScale);
            if (std::abs(a.position.y - b.position.y) > std::max({2.2f, sa, sb})) {
                continue;
            }
            auto& ca = contacts.at(a.id);
            auto& cb = contacts.at(b.id);
            const auto delta = Horizontal(a) - Horizontal(b);
            const auto approach = ClosestApproach(ca.previous - cb.previous, delta);
            const float radius = std::max(1.05f, sa * 0.54f) + std::max(1.05f, sb * 0.54f);
            if (glm::dot(approach, approach) > radius * radius) {
                continue;
            }
            const float sign = a.id < b.id ? -1.0f : 1.0f;
            const auto normal = glm::dot(delta, delta) > 1e-5f ? glm::normalize(delta) :
                glm::dot(approach, approach) > 1e-5f ? glm::normalize(approach) : glm::vec2(sign, -sign) * 0.7071f;
            const float ratioA = std::clamp(std::pow(sb / sa, 0.8f), 0.45f, 2.0f);
            const float ratioB = std::clamp(std::pow(sa / sb, 0.8f), 0.45f, 2.0f);
            // Soft separation is independent of the 1 s spawn grace and the per-pair cooldown.
            const float overlap = std::max(0.7f, sa * 0.4f) + std::max(0.7f, sb * 0.4f) - glm::length(delta);
            if (overlap > 0.15f) {
                const float step = std::min(overlap * 0.35f, (survival ? 4.0f : 4.5f) * float(config.fixedSeconds));
                ca.separation += normal * (step * ratioA);
                cb.separation -= normal * (step * ratioB);
            }
            auto& last = lastBump[{a.id, b.id}];
            if (now < 1000 || (last && now < last + 460)) {
                continue;
            }
            last = now;
            const auto bump = [&](const std::string& id, Contact& contact, glm::vec2 direction, float ratio) {
                const auto speed = direction * ((survival ? 15.0f : 19.5f) * ratio);
                contact.velocity = {RoundHundredth(speed.x), RoundHundredth(speed.y)};
                contact.hop = RoundHundredth(std::clamp((survival ? 4.8f : 5.6f) * std::pow(ratio, 0.45f), 2.8f, 8.0f));
                const auto duration = static_cast<Counter>(std::lround(std::clamp(
                    (survival ? 200.0f : 220.0f) * std::pow(ratio, 0.55f), 120.0f, 340.0f)));
                contact.stunUntilMs = now + duration;
                emit(id, "PlayerBump", duration);
            };
            bump(a.id, ca, normal, ratioA);
            bump(b.id, cb, -normal, ratioB);
        }
    }
    for (const auto& id : order) {
        contacts.at(id).previous = Horizontal(players.at(id));
    }
}

void ModeRules::Paint(const std::vector<Jelly>& jellies)
{
    // JellyPang visits players in join order, including intermediate repaints in one pass.
    for (const auto& id : order) {
        auto& p = players.at(id);
        for (std::size_t index = 0; index < jellies.size(); ++index) {
            const auto& jelly = jellies[index];
            if (jelly.consumed || !Near(p.position, jelly.position, 3.3f, 4.5f)) {
                continue;
            }
            auto& owner = owners[jelly.id];
            if (owner == id) {
                continue;
            }
            if (!owner.empty()) {
                --players.at(owner).paintCount;
            }
            owner = id;
            ++p.paintCount;
            emit(owner, "JellyPainted", index);
        }
    }
    for (auto& [id, p] : players) {
        p.status.score = p.paintCount * 100;
    }
}

void ModeRules::StartSurvival()
{
    std::vector<int> centers;
    for (int i = 0; i < 25; ++i) {
        tiles.push_back({i, {(i % 5 - 2) * 10.35f, 0, (i / 5 - 2) * 10.35f}});
        centers.push_back(i);
    }
    std::stable_sort(centers.begin(), centers.end(), [&](int a, int b) {
        return glm::length(tiles[a].position) < glm::length(tiles[b].position);
    });
    std::size_t index = 0;
    for (const auto& id : order) {
        auto& p = players.at(id);
        p.status.moveSpeed = 15;
        p.status.jumpForce = 13;
        p.status.level = 1;
        p.status.modelScale = scales.front();
        const auto tile = centers[index++ % centers.size()];
        Relocate(p, tiles[tile].position + glm::vec3(0, 0.5f, 0));
    }
    nextWave = Pattern(0).safeMs;
    SpawnPickups();
}

void ModeRules::SpawnPickups()
{
    std::vector<int> available;
    for (const auto& tile : tiles) {
        if (tile.phase == "normal" && std::none_of(pickups.begin(), pickups.end(),
            [&](const JellyState& item) { return item.tileId == tile.id; })) {
            available.push_back(tile.id);
        }
    }
    Shuffle(available, random);
    for (const auto id : available) {
        if (pickups.size() >= 16) {
            break;
        }
        JellyState item;
        item.id = "sj-" + std::to_string(++jellySequence);
        item.tileId = id;
        item.visualTemplate = static_cast<int>(GameRandom::Below(random, 6));
        item.type = ColorType(item.visualTemplate);
        const auto x = GameRandom::Range(random, -2.25f, 2.25f);
        const auto z = GameRandom::Range(random, -2.25f, 2.25f);
        item.position = tiles[id].position + glm::vec3(x, 0.1f, z);
        pickups.push_back(std::move(item));
    }
}

void ModeRules::AdvanceTiles()
{
    bool restored = false;
    for (auto& tile : tiles) {
        if (!tile.untilMs || now < tile.untilMs) {
            continue;
        }
        if (tile.phase == "blinking") {
            tile.phase = "gone";
            tile.untilMs = now + 3000;
            for (auto& item : pickups) {
                if (item.tileId == tile.id) {
                    item.fallenAtMs = now;
                }
            }
        } else {
            tile.phase = "normal";
            tile.untilMs = 0;
            restored = true;
        }
    }
    for (auto& item : pickups) {
        if (item.fallenAtMs) {
            const float seconds = (now - item.fallenAtMs) * 0.001f;
            item.position.y = 0.1f - 9.8f * seconds * seconds;
        }
    }
    pickups.erase(std::remove_if(pickups.begin(), pickups.end(), [&](const auto& item) {
        return item.fallenAtMs && now >= item.fallenAtMs + 1800;
    }), pickups.end());
    if (restored) {
        nextWave = now + Pattern(++cycle).safeMs;
        emit("", "PlatformsRestored", cycle);
    }
    if (nextWave && now >= nextWave) {
        const auto pattern = Pattern(cycle);
        std::vector<int> options;
        for (const auto& tile : tiles) {
            if (tile.phase == "normal") {
                options.push_back(tile.id);
            }
        }
        Shuffle(options, random);
        const int count = std::min(pattern.dropCount, static_cast<int>(options.size()) - 4);
        for (int i = 0; i < count; ++i) {
            auto& tile = tiles[options[i]];
            tile.phase = "blinking";
            tile.untilMs = now + pattern.blinkMs;
        }
        nextWave = 0;
        emit("", "PlatformWarning", count);
    }
}

void ModeRules::CheckSurvivors()
{
    const auto alive = std::count_if(players.begin(), players.end(), [](const auto& entry) {
        return entry.second.alive;
    });
    if (alive == 0 || (initialCount > 1 && alive == 1)) {
        reason = alive ? "last_survivor" : "eliminated";
    }
}

void ModeRules::Survival()
{
    for (const auto& id : order) {
        auto& p = players.at(id);
        auto& s = p.status;
        if (!p.alive) {
            continue;
        }
        if (now >= 2500 && p.position.y <= -12.5f && now >= lastFall[id] + 1500) {
            lastFall[id] = now;
            if (s.level == 1) {
                p.alive = false;
                ++p.deaths;
                ResetContact(p);
                s.outcome = Outcome::Failure;
                emit(id, "Eliminated", now);
            } else {
                --s.level;
                s.modelScale = scales.at(s.level - 1);
                s.absorbedSinceGrowth = 0;
                std::vector<int> safe;
                for (const auto& tile : tiles) {
                    if (tile.phase == "normal") {
                        safe.push_back(tile.id);
                    }
                }
                const auto tile = safe.at(GameRandom::Below(random, static_cast<std::uint32_t>(safe.size())));
                Relocate(p, tiles.at(tile).position + glm::vec3(0, 2, 0));
                emit(id, "SafeReturn", tile);
            }
            continue;
        }
        for (auto it = pickups.begin(); it != pickups.end();) {
            if (!it->fallenAtMs && Near(p.position, it->position, 1.6f + s.modelScale * 0.45f, 3.5f)) {
                s.score += 100;
                ++s.absorbedSinceGrowth;
                if (s.level < 5 && s.absorbedSinceGrowth >= 2) {
                    s.absorbedSinceGrowth = 0;
                    ++s.level;
                    s.modelScale = scales.at(s.level - 1);
                    emit(id, "LevelChanged", s.level);
                }
                emit(id, "SurvivalPickup", it->tileId);
                it = pickups.erase(it);
            } else {
                ++it;
            }
        }
    }
    CheckSurvivors();
}

void ModeRules::Resolve(const std::vector<Jelly>& jellies)
{
    if (Finished()) {
        return;
    }
    relocations.clear();
    if (config.mode == "classic") {
        Classic();
    } else if (config.mode == "survival") {
        Survival();
    } else if (config.mode == "color_paint") {
        Paint(jellies);
    }
    if (!Finished() && order.size() >= 2) {
        ResolveContacts();
    }
    const auto remaining = std::max(0.0, config.limitSeconds - now / 1000.0);
    for (auto& [id, p] : players) {
        p.status.remaining = remaining;
    }
    if (!Finished() && remaining == 0) {
        reason = "timeout";
    }
}

void ModeRules::WriteSnapshot(WorldSnapshot& snapshot) const
{
    snapshot.elapsedMs = now;
    snapshot.tiles = tiles;
    snapshot.nextWaveMs = nextWave;
    snapshot.cycle = cycle;
    if (config.mode == "survival") {
        snapshot.jellies = pickups;
    } else if (config.mode == "color_paint") {
        for (auto& jelly : snapshot.jellies) {
            const auto it = owners.find(jelly.id);
            if (it != owners.end()) {
                jelly.ownerId = it->second;
                jelly.tint = players.at(jelly.ownerId).status.renderedColor;
            }
        }
    }
}

bool RanksAhead(const std::string& mode, const PlayerState& a, const PlayerState& b)
{
    // The JS host uses a stable sort over the room's insertion order.
    if (mode == "color_paint") {
        if (a.paintCount != b.paintCount) {
            return a.paintCount > b.paintCount;
        }
        const auto left = Fold(a.name), right = Fold(b.name);
        if (left != right) {
            return left < right;
        }
        if (a.name != b.name) {
            // For equal Latin letters localeCompare puts lower case first.
            return a.name > b.name;
        }
        return a.rosterIndex < b.rosterIndex;
    }
    if (mode == "survival" && a.alive != b.alive) {
        return a.alive;
    }
    if (mode == "eat_battle" && a.kills != b.kills) {
        return a.kills > b.kills;
    }
    if (mode == "classic" && a.clearRank != b.clearRank) {
        return b.clearRank == 0 || (a.clearRank && a.clearRank < b.clearRank);
    }
    const auto left = std::tie(a.status.level, a.status.score);
    const auto right = std::tie(b.status.level, b.status.score);
    return left == right ? a.rosterIndex < b.rosterIndex : left > right;
}

MatchResult ModeRules::Result(Counter tick) const
{
    MatchResult result{config.matchId, reason.empty() ? "aborted" : reason, tick};
    if (!Finished()) {
        return result;
    }
    std::vector<const PlayerState*> ranked;
    for (const auto& id : order) {
        ranked.push_back(&players.at(id));
    }
    std::stable_sort(ranked.begin(), ranked.end(), [&](const auto* a, const auto* b) {
        return RanksAhead(config.mode, *a, *b);
    });
    for (const auto* player : ranked) {
        result.standings.push_back({player->id, player->status.score, int(result.standings.size()) + 1});
    }
    if (!ranked.empty() && reason != "eliminated") {
        result.winnerId = ranked.front()->id;
    }
    return result;
}
}
