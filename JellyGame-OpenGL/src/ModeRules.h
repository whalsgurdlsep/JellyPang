#pragma once

#include "CoreProtocol.h"
#include "JellyAbsorption.h"

#include <random>

namespace JellyCore {
struct SurvivalPattern {
    int safeMs, blinkMs, dropCount;
};

SurvivalPattern Pattern(int cycle);
float BattleSpeed(float base, float scale);
bool CanEatOnContact(const PlayerState& attacker, const PlayerState& victim, Counter nowMs);
bool CanEat(const PlayerState& attacker, const PlayerState& victim, Counter nowMs);
bool SupportedMode(const std::string& mode);
bool RanksAhead(const std::string& mode, const PlayerState& a, const PlayerState& b);

// Created once per match. World contacts and movement are supplied by the host.
class ModeRules {
public:
    using Roster = std::vector<std::pair<std::string, PlayerState>>;
    struct ContactMotion {
        glm::vec2 offset{};
        float hop = 0;
        bool stunned = false;
    };
    using Notify = std::function<void(const std::string&, std::string_view, Counter)>;

    ModeRules(const MatchConfig& config, Notify notify);
    void Start(Roster initial);
    const ContactMotion& Motion(const std::string& id) const { return contacts.at(id).motion; }
    void Leave(const std::string& id);
    void Prepare(Counter tick);
    void Resolve(const std::vector<StageTwo::Jelly>& jellies);
    void WriteSnapshot(WorldSnapshot& snapshot) const;
    MatchResult Result(Counter tick) const;
    bool Active(const std::string& id) const;
    Counter ElapsedMs() const { return now; }
    bool Finished() const { return !reason.empty(); }
    bool UsesAbsorption() const { return config.mode == "classic" || config.mode == "eat_battle"; }
    const std::string& Mode() const { return config.mode; }
    const std::vector<TileState>& Tiles() const { return tiles; }
    const std::vector<JellyState>& Pickups() const { return pickups; }
    const std::map<std::string, glm::vec3>& Relocations() const { return relocations; }
    const PlayerState& Player(const std::string& id) const { return players.at(id); }
    void Sync(const std::string& id, const PlayerState& state);

private:
    void Classic();
    void ResolveContacts();
    void Eat(PlayerState& attacker, PlayerState& victim);
    void ResetContact(const PlayerState& player);
    void Paint(const std::vector<StageTwo::Jelly>& jellies);
    void StartSurvival();
    void AdvanceTiles();
    void SpawnPickups();
    void Survival();
    void CheckSurvivors();
    void Relocate(PlayerState& player, glm::vec3 position);

    MatchConfig config;
    Notify emit;
    std::mt19937 random;
    struct Contact {
        glm::vec2 previous{}, velocity{}, separation{};
        float hop = 0;
        Counter stunUntilMs = 0;
        ContactMotion motion;
    };
    std::map<std::string, PlayerState> players;
    std::vector<std::string> order;
    std::map<std::string, Contact> contacts;
    std::map<std::pair<std::string, std::string>, Counter> lastBump;
    std::map<std::string, glm::vec3> relocations;
    std::map<std::string, Counter> lastFall;
    std::map<std::string, std::string> owners;
    std::vector<TileState> tiles;
    std::vector<JellyState> pickups;
    std::string reason;
    glm::vec3 spawn{};
    float baseSpeed = 0;
    int cleared = 0, cycle = 0, jellySequence = 0;
    Counter now = 0, nextWave = 0;
    std::size_t initialCount = 0;
};
}
